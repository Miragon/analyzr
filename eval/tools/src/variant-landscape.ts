// Descriptive landscapes for live runs (M6 §3.12), and how an agent dealt
// with what they only hint at.
//
//   node src/variant-landscape.ts write <landscape> <variant> <dir> [--part] [--no-docs]
//   node src/variant-landscape.ts boxes <dir>/<name> <recordings dir>
//
// `write` puts a variant of eval:descriptive (lib/descriptive.mjs) into
// <dir>/<landscape>-<variant> as a landscape of its own: `analyzr seed` loads
// it with `--corpus <dir>`, `pnpm eval:live` records and scores a run on it with
// `--corpus <dir> --landscape <landscape>-<variant> --out <recordings dir>`,
// that directory outside eval/recordings: eval:replay scores no landscape the
// corpus does not have. It differs from what eval:descriptive scores in one
// thing: the ids. The corpus's say what an
// element was before the transform (`Call_…`, `Task_…`) and some of them whom
// it calls (`Call_Mahnwesen`), which an agent reads in every ref. So every
// element gets an id as bpmn-js gives them (`Activity_0k3x9ab`), a hash of its
// ref, and expected.yaml names the new ones. Nothing of it is
// committed: it is generated from the corpus, which must never hold a holdout
// here (a run on one is never a reason to change a procedure).
//
// `--part` leaves out every third model (by key) and the pairs that end in one,
// as <landscape>-<variant>-part: what stood for a process there now stands for
// one nobody uploaded, named as before. A whole landscape is kind to whoever
// links by name, since nearly every name in it has its process. `--no-docs`
// leaves out every documentation (<landscape>-<variant>-no-docs): the corpus's
// say much that a drawing without an engine often does not.
//
// `boxes` reads the recordings of runs on it and counts what became of the
// ends the models only hint at (`inferredRoles`: a subprocess without content,
// a task that talks to a pool without a process) and of the calls without a
// target: those that stand for something in the landscape and those that stand
// for nothing, and of each how many got the right link, only a wrong one, or
// none. The precision of the pairs alone hides the second group. A holdout has
// no such counts (decision 33).
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { isPlacementLine } from '@analyzr/contracts';
import { inferredRoles, poolTalks } from '@analyzr/relations';
import { stringify as stringifyYaml } from 'yaml';

import { VARIANTS, neutralIds, renameIds, type Variant } from '../lib/descriptive.mjs';
import { CORPUS_DIR } from './corpus.ts';
import { landscapeVariants } from './descriptive.ts';
import { loadLandscapeMeta, runLandscape, type LandscapeRun } from './landscape.ts';
import { loadRecordings, type RecordingFile } from './recordings.ts';
import { invalidProposal } from './replay-score.ts';

export const USAGE = `usage: node src/variant-landscape.ts write <landscape> <variant> <dir> [--part] [--no-docs]
       node src/variant-landscape.ts boxes <dir>/<name> <recordings dir>
`;

/** The variants an agent can work: engine-stripped still names the call targets by their ids. */
export const LIVE_VARIANTS = VARIANTS.filter((v): v is Exclude<Variant, 'engine-stripped'> => v !== 'engine-stripped');

/**
 * A landscape's variant with neutral ids, as the files of a landscape
 * directory (by path below it); with `part` without every third model,
 * without `docs` with no documentation.
 */
export async function variantLandscape(
  landscapeDir: string,
  variant: Variant,
  { part = false, docs = true }: { part?: boolean; docs?: boolean } = {},
): Promise<{ name: string; files: Map<string, string> }> {
  const meta = await loadLandscapeMeta(landscapeDir);
  if (meta.split === 'holdout') throw new Error(`${meta.name} is a holdout landscape`);
  const name = `${meta.name}-${variant}${docs ? '' : '-no-docs'}${part ? '-part' : ''}`;
  const { loaded, variants } = await landscapeVariants(landscapeDir);
  const files = new Map<string, string>();
  const whole = await Promise.all(
    (variants.get(variant) ?? []).map(async (m) => ({ ...m, ids: await neutralIds(m.key, m.xml) })),
  );
  // The longest first, so an id that starts another never cuts it short. An id
  // several models have (a copied file's process) reads as the first one's.
  const all = new Map<string, string>();
  const taken = new Map<string, string>();
  for (const m of whole) {
    for (const [id, to] of m.ids) {
      const ref = `${m.key}#${id}`;
      if (taken.has(to)) throw new Error(`${ref} and ${taken.get(to)} get the same new id ${to}`);
      taken.set(to, ref);
      if (!all.has(id)) all.set(id, to);
    }
  }
  const named = new Map([...all].sort(([a], [b]) => b.length - a.length || (a < b ? -1 : 1)));
  // The models come sorted by key.
  const models = whole.filter((_, i) => !part || i % 3 !== 2);
  for (const m of models) files.set(`models/${m.key}.bpmn`, await renameIds(m.xml, m.ids, named, { docs }));

  const idsOf = new Map(models.map((m) => [m.key, m.ids]));
  const renamed = (ref: string): string => {
    const [key = '', id = ''] = ref.split('#');
    const to = idsOf.get(key)?.get(id);
    if (to === undefined) throw new Error(`expected.yaml names ${ref}, which ${name} does not have`);
    return `${key}#${to}`;
  };
  files.set('landscape.yaml', stringifyYaml({ ...meta, name, variant }));
  const isKept = (ref: string): boolean => idsOf.has(ref.split('#')[0] ?? '');
  const relations = loaded.expected.relations
    .filter((r) => isKept(r.from) && isKept(r.to))
    .map((r) => ({ ...r, from: renamed(r.from), to: renamed(r.to) }));
  // The findings come from call targets and message names, which the variant has lost.
  files.set('expected.yaml', stringifyYaml({ relations, expected_findings: [] }));
  return { name, files };
}

export const BOX_KINDS = ['subprocess', 'call', 'task'] as const;
/** What a hinted end is: a subprocess without content, a call without a target, a task that talks to a pool. */
export type BoxKind = (typeof BOX_KINDS)[number];

/** What became of the hinted ends of one kind in one run. */
export interface BoxCounts {
  /** Ends with a must_link or may_link pair: linked to one of them, only to others, not at all. */
  real: { ends: number; right: number; wrong: number; none: number };
  /** Ends without one: linked anyway, or left alone. */
  empty: { ends: number; linked: number; none: number };
  /** Of the ends without any link, those the run reported a gap on. */
  gaps: number;
  /** The highest confidence of a link from or to such an end. */
  maxConfidence: number;
  /** Links from or to such an end that ask nobody. */
  unasked: number;
}

/**
 * Counts, per kind, what a recorded run made of the ends the landscape's
 * models only hint at. A pair two tasks propose counts once, as in the scores
 * of a replay: with its highest confidence, asked if one of them asks.
 *
 * @throws for a holdout, whose exact counts are shown nowhere
 */
export function scoreBoxes(rec: RecordingFile, run: LandscapeRun): Record<BoxKind, BoxCounts> {
  if (run.meta.split === 'holdout') throw new Error(`${run.meta.name} is a holdout: its ends are not counted`);
  const ends: { ref: string; side: 'from' | 'to'; kind: BoxKind }[] = [];
  const known = new Set<string>();
  for (const m of run.facts.models) {
    const talks = poolTalks(m.facts);
    for (const f of m.facts) {
      known.add(f.ref);
      if (f.kind === 'call' && f.keyRaw === '') ends.push({ ref: f.ref, side: 'from', kind: 'call' });
      for (const { side } of inferredRoles(f, talks)) {
        ends.push({ ref: f.ref, side, kind: f.kind === 'subprocess' ? 'subprocess' : 'task' });
      }
    }
  }
  const real = new Set(run.expected.relations.filter((r) => r.expect !== 'must_not_link').map((r) => `${r.from} -> ${r.to}`));
  const proposals = new Map<string, { from: string; to: string; confidence: number; asks: boolean }>();
  const gaps = new Set<string>();
  for (const line of rec.lines) {
    if (isPlacementLine(line)) continue;
    for (const [i, item] of line.submission.relations.entries()) {
      const answered = line.result?.items.find((x) => x.index === i)?.result;
      if (invalidProposal(item, answered, known) !== null) continue;
      const { from, to } = item;
      const before = proposals.get(`${from} -> ${to}`);
      proposals.set(`${from} -> ${to}`, {
        from,
        to,
        confidence: Math.max(item.confidence, before?.confidence ?? 0),
        asks: !!item.question?.trim() || before?.asks === true,
      });
    }
    // As scoreGaps counts them: what the server refused was not reported.
    for (const [i, gap] of (line.submission.gaps ?? []).entries()) {
      const answer = line.result?.gaps?.items.find((x) => x.index === i)?.result;
      if (answer === undefined || answer === 'stored') gaps.add(gap.subject);
    }
  }
  const out = Object.fromEntries(
    BOX_KINDS.map((kind): [BoxKind, BoxCounts] => [
      kind,
      { real: { ends: 0, right: 0, wrong: 0, none: 0 }, empty: { ends: 0, linked: 0, none: 0 }, gaps: 0, maxConfidence: 0, unasked: 0 },
    ]),
  ) as Record<BoxKind, BoxCounts>;
  const unasked = new Map(BOX_KINDS.map((kind) => [kind, new Set<string>()]));
  for (const { ref, side, kind } of ends) {
    const counts = out[kind];
    const links = [...proposals.values()].filter((p) => p[side] === ref);
    const right = links.some((p) => real.has(`${p.from} -> ${p.to}`));
    counts.maxConfidence = Math.max(counts.maxConfidence, ...links.map((p) => p.confidence));
    // One between two such ends is one link.
    for (const p of links) if (!p.asks) unasked.get(kind)?.add(`${p.from} -> ${p.to}`);
    if (links.length === 0 && gaps.has(ref)) counts.gaps++;
    if (run.expected.relations.some((r) => r.expect !== 'must_not_link' && r[side] === ref)) {
      counts.real.ends++;
      counts.real[right ? 'right' : links.length > 0 ? 'wrong' : 'none']++;
    } else {
      counts.empty.ends++;
      counts.empty[links.length > 0 ? 'linked' : 'none']++;
    }
  }
  for (const kind of BOX_KINDS) out[kind].unasked = unasked.get(kind)?.size ?? 0;
  return out;
}

const KIND_TEXT: Readonly<Record<BoxKind, string>> = {
  subprocess: 'subprocess without content',
  call: 'call without a target',
  task: 'task that talks to a pool',
};

/** One line per kind of end the landscape has. */
export function boxLines(counts: Record<BoxKind, BoxCounts>): string[] {
  return BOX_KINDS.filter((k) => counts[k].real.ends + counts[k].empty.ends > 0).map((k) => {
    const { real, empty, gaps, maxConfidence, unasked } = counts[k];
    return (
      `  ${KIND_TEXT[k]}: ${real.ends} stand for something (${real.right} linked right, ${real.wrong} only wrong, ${real.none} not at all), ` +
      `${empty.ends} for nothing (${empty.linked} linked, ${empty.none} left alone); ${gaps} with a gap instead of a link; ` +
      `confidence at most ${maxConfidence}, ${unasked} without a question`
    );
  });
}

async function main(args: string[]): Promise<number> {
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: { part: { type: 'boolean', default: false }, 'no-docs': { type: 'boolean', default: false } } });
  const [command, ...rest] = positionals;
  if (command === 'write' && rest.length === 3) {
    const [landscape = '', variant = '', dir = ''] = rest;
    const known = LIVE_VARIANTS.find((v) => v === variant);
    if (known === undefined) {
      process.stderr.write(`unknown variant ${variant}; one of ${LIVE_VARIANTS.join(', ')}\n`);
      return 2;
    }
    const { name, files } = await variantLandscape(path.join(CORPUS_DIR, landscape), known, {
      part: values.part,
      docs: !values['no-docs'],
    });
    const out = path.join(path.resolve(dir), name);
    await rm(path.join(out, 'models'), { recursive: true, force: true });
    for (const [file, text] of files) {
      await mkdir(path.dirname(path.join(out, file)), { recursive: true });
      await writeFile(path.join(out, file), text);
    }
    process.stdout.write(`${out}: ${files.size} files\n`);
    return 0;
  }
  if (command === 'boxes' && rest.length === 2) {
    const [dir = '', recordings = ''] = rest;
    const run = await runLandscape(path.resolve(dir));
    const files = (await loadRecordings(path.resolve(recordings))).filter((r) => r.landscape === run.meta.name);
    if (files.length === 0) throw new Error(`no recording of ${run.meta.name} in ${recordings}`);
    for (const rec of files) process.stdout.write([rec.path, ...boxLines(scoreBoxes(rec, run)), ''].join('\n'));
    return 0;
  }
  process.stderr.write(USAGE);
  return 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2)).catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  });
}
