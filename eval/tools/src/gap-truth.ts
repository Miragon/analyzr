// The truth of a gap landscape (M6 §4.7): `eval/gaps/<name>/expected-gaps.yaml`,
// the facts removed from a base landscape of eval/corpus (plants) and the
// gaps the base has by itself (natural). The generator (lib/gaps.mjs) reads
// the plants to remove them, the scorer (gap-score.ts) both, so there is one
// hand-written list. Loads no bpmn-moddle.
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import { GAP_KINDS, Ref } from '@analyzr/contracts';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

export const GAP_TRUTH_FILE = 'expected-gaps.yaml';

/** What a plant removed. */
export const PLANT_TYPES = ['documentation', 'message-name', 'call-target', 'partner-model', 'start-label'] as const;
export type PlantType = (typeof PLANT_TYPES)[number];

const Id = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const Text = z.string().trim().min(1);
const Kinds = z.array(z.enum(GAP_KINDS)).min(1);

/** A pair the base landscape requires (`must_link`) and whose evidence went with the plant. */
export const LostPair = z.strictObject({
  type: z.enum(['call', 'message', 'signal', 'trigger']),
  from: Ref,
  to: Ref,
});
export type LostPair = z.infer<typeof LostPair>;

const plant = {
  id: Id,
  /** The ref a gap should name, in the gap landscape. */
  subject: Ref,
  /** Other refs for the same missing fact (the black-box pool of a removed partner, the process of an unlabelled start). */
  also: z.array(Ref).default([]),
  kinds: Kinds,
  /** Refs of the base landscape. */
  lost_pairs: z.array(LostPair),
  /** What is lost, in words. */
  lost: Text,
  /**
   * `false` where a careful agent rightly reports nothing: it can judge
   * without the fact. The fact stays removed, so a gap there is not false, but
   * neither demanded nor measured.
   */
  counts: z.boolean().default(true),
  /** Why it does not count, in one line; only with `counts: false`. */
  why: Text.regex(/^.*$/, 'one line only').optional(),
};

export const Plant = z.discriminatedUnion('type', [
  z.strictObject({ ...plant, type: z.literal('documentation') }),
  z.strictObject({ ...plant, type: z.literal('message-name') }),
  z.strictObject({ ...plant, type: z.literal('call-target') }),
  z.strictObject({
    ...plant,
    type: z.literal('partner-model'),
    /** The removed model. */
    model: Text,
    /** The black-box pool in its place, and the message flow's name. */
    pool: z.strictObject({ id: Text, name: Text, flow: Text }),
  }),
  z.strictObject({
    ...plant,
    type: z.literal('start-label'),
    /** The start event's id in the base: an id made of the label would still tell it. */
    renamed_from: Text,
  }),
]);
export type Plant = z.infer<typeof Plant>;

/** A gap the base landscape has as it is, so the gap landscape too. */
export const NaturalGap = z.strictObject({
  id: Id,
  subject: Ref,
  also: z.array(Ref).default([]),
  kinds: Kinds,
  reason: Text,
});
export type NaturalGap = z.infer<typeof NaturalGap>;

export const GapTruth = z
  .strictObject({
    /** The landscape of eval/corpus it is derived from. */
    base: Id,
    plants: z.array(Plant).min(1),
    natural: z.array(NaturalGap),
  })
  .superRefine((truth, ctx) => {
    const once = (what: string, values: readonly string[]) => {
      for (const v of new Set(values.filter((x, i) => values.indexOf(x) !== i))) {
        ctx.addIssue({ code: 'custom', message: `${what} ${v} is listed twice` });
      }
    };
    once('id', [...truth.plants, ...truth.natural].map((g) => g.id));
    // A gap has one subject, so two entries of a list on one ref could not be told apart.
    once('subject', truth.plants.flatMap((p) => [p.subject, ...p.also]));
    once('subject', truth.natural.flatMap((n) => [n.subject, ...n.also]));
    once('lost pair', truth.plants.flatMap((p) => p.lost_pairs.map((l) => `${l.type} ${l.from} ${l.to}`)));
    for (const p of truth.plants) {
      const refuse = (message: string) => ctx.addIssue({ code: 'custom', message: `${p.id}: ${message}` });
      if (!p.counts && p.why === undefined) refuse('counts: false needs a why');
      if (p.counts && p.why !== undefined) refuse('a why is for counts: false only');
      // A gap is only what kept the agent from judging a pair or finding a partner.
      if (p.counts && p.type === 'documentation' && p.lost_pairs.length === 0) {
        refuse('a documentation that costs no pair cannot count');
      }
    }
  });
export type GapTruth = z.infer<typeof GapTruth>;

/** Reads `expected-gaps.yaml` of a landscape directory; `null` where there is none. */
export async function loadGapTruth(dir: string): Promise<GapTruth | null> {
  let text: string;
  try {
    text = await readFile(path.join(dir, GAP_TRUTH_FILE), 'utf8');
  } catch (err) {
    if ((err as { code?: string }).code === 'ENOENT') return null;
    throw err;
  }
  const parsed = GapTruth.safeParse(parseYaml(text));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`${path.basename(dir)}/${GAP_TRUTH_FILE}: ${issue?.path.join('.') ?? ''}: ${issue?.message ?? ''}`);
  }
  return parsed.data;
}

/** Every directory below `gapsDir` with an expected-gaps.yaml, sorted; none where there is no such directory. */
export async function listGapDirs(gapsDir: string): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(gapsDir);
  } catch (err) {
    if ((err as { code?: string }).code === 'ENOENT') return [];
    throw err;
  }
  const dirs = names.sort().map((name) => path.join(gapsDir, name));
  const truths = await Promise.all(dirs.map((dir) => stat(path.join(dir, GAP_TRUTH_FILE)).catch(() => null)));
  return dirs.filter((_, i) => truths[i]?.isFile());
}
