// Scores what a recording says a model lacks (M6 §4.7): the gaps an agent
// reported and its no-links coded `missing-info`, against a gap landscape's
// expected-gaps.yaml. Two landscapes are scored, both dev: the gap landscape
// itself (were the removed facts missed?) and its base (does an agent claim
// gaps where there are none?). Any other has no gap truth, so no number.
// Pure.
//
// A recording's gaps are those the server stored, one per subject and the
// newest of it, as „Offene Fragen“ asks them; for a line without an answer
// (dry run) kind and subject are checked here. Each is, by its subject and
// kind,
// - planted: names a plant (its subject, or a ref listed as `also`, such as
//   the pool of a removed partner or the process of an unlabelled start);
// - natural: names a gap the base has by itself;
// - neutral: says at the other end of a pair that lost its evidence that its
//   partner is missing, on the gap landscape only: so it is, but nothing was
//   removed there;
// - false: anything else, a listed subject with a kind that does not fit
//   included.
// A plant is reported by such a gap, or by a no-link coded `missing-info`
// with an end on its subject; where the subject is a process, with an end
// anywhere inside it, since pairs end at elements, not at processes. A pair
// two tasks judged counts as `missing-info` when one of them said so.
// A plant that is not reported may still be no miss: the agent proposed the
// pair the removed fact carried, from what the models still tell. That is
// shown beside the measure (`linked`) and does not enter it.
// A plant that does not count (`counts: false`: a careful agent rightly says
// nothing there) is reported the same way and its gap is not false either,
// but it is counted apart and enters no measure.
import {
  GAP_KINDS,
  isPlacementLine,
  type GapKind,
  type RelationRecordingLine,
} from '@analyzr/contracts';

import { askedByCode, gapSubjectsOf } from './gap-subjects.ts';
import type { GapTruth, Plant } from './gap-truth.ts';
import type { LandscapeRun } from './landscape.ts';
import type { RecordingFile } from './recordings.ts';
import { invalidProposal } from './replay-score.ts';

/** A gap landscape with its truth and what scoring both landscapes needs. */
export interface GapLandscape {
  name: string;
  truth: GapTruth;
  /** The required pairs of the gap landscape, all required by the base too: what both can be compared on. */
  sharedPairs: ReadonlySet<string>;
}

/** A gap in the report: what it names, never the agent's words. */
export interface GapRow {
  kind: GapKind;
  subject: string;
  /** Code asks the same without any agent. */
  repeats: boolean;
}

export interface PlantRow {
  id: string;
  type: Plant['type'];
  subject: string;
  /** Whether the gate asks for it (`counts` in expected-gaps.yaml). */
  counts: boolean;
  /** How it was reported; `null` when it was not. */
  by: 'gap' | 'no-link' | null;
  /** Not reported, but a pair that lost its evidence was proposed all the same. */
  linked: boolean;
  /** The kind of a gap on its subject that does not fit, if any. */
  otherKind: GapKind | null;
}

export interface GapScore {
  /** Path below `eval/recordings`. */
  file: string;
  procedure: string;
  agent: string;
  llmModel: string;
  landscape: string;
  split: 'dev';
  /** The gap landscape, and whether this recording worked on it or on its base. */
  gapLandscape: string;
  base: string;
  side: 'gaps' | 'base';
  /** Gaps that count, and those the server refused (a second one on the same subject too). */
  gaps: number;
  refused: number;
  /** Those of them that repeat a question code asks without any agent. */
  repeating: number;
  /** The plants (none on the base), also those that do not count. */
  plants: PlantRow[];
  /** The plants that count, and how many of them were reported. */
  plantsCounted: number;
  plantsReported: number;
  /** Those that count and were not reported, but whose pair was proposed all the same: shown, in no measure. */
  plantsLinked: number;
  /** The plants that do not count: shown, in no measure. */
  notCounted: { listed: number; reported: number };
  natural: { listed: number; reported: number };
  neutral: number;
  false: GapRow[];
  /** Distinct pairs no-linked with `missing-info` (in one task at least), among the distinct pairs no-linked and never proposed. */
  missingInfo: { pairs: number; noLinks: number };
  /** Shared required pairs proposed (without the rule tier's calls). */
  shared: { found: number; pairs: number };
}

const MISSING_INFO = 'missing-info';

/** What the untouched end of a pair that lost its evidence may rightly miss. */
const PARTNER_KINDS: readonly GapKind[] = ['missing-partner', 'external-party-unclear', 'unknown-trigger'];

/** The code of a no-link's reason (`missing-info: …`), lowercase, as the server reads it; `null` without one. */
export const noLinkCode = (reason: string): string | null =>
  /^\s*([A-Za-z][A-Za-z-]*)\s*:/.exec(reason)?.[1]?.toLowerCase() ?? null;

const pairKey = (from: string, to: string): string => `${from} -> ${to}`;

const isKind = (kind: string): kind is GapKind => (GAP_KINDS as readonly string[]).includes(kind);

const relationLines = (rec: RecordingFile): RelationRecordingLine[] =>
  rec.lines.filter((l): l is RelationRecordingLine => !isPlacementLine(l));

/** Whether a recording says anything about gaps: a `gaps` field, even an empty one, or a no-link coded `missing-info`. */
export function speaksOfGaps(rec: RecordingFile): boolean {
  return relationLines(rec).some(
    ({ submission }) =>
      submission.gaps !== undefined || submission.noLinks.some((n) => noLinkCode(n.reason ?? '') === MISSING_INFO),
  );
}

/** The landscape's truth with its shared pairs, from the run on it. */
export function gapLandscapeOf(truth: GapTruth, run: LandscapeRun): GapLandscape {
  return {
    name: run.meta.name,
    truth,
    sharedPairs: new Set(
      run.expected.relations.filter((r) => r.expect === 'must_link').map((r) => pairKey(r.from, r.to)),
    ),
  };
}

/**
 * Scores a recording on a gap landscape or its base, whose run is `run`.
 *
 * @throws if either is a holdout: no gap number of a holdout exists, so none can be shown
 */
export function scoreGaps(rec: RecordingFile, run: LandscapeRun, gapLandscape: GapLandscape): GapScore {
  if (run.meta.split !== 'dev') throw new Error(`${run.meta.name} is a holdout: its gaps are not scored`);
  const { truth, name, sharedPairs } = gapLandscape;
  const side = rec.landscape === name ? 'gaps' : 'base';
  const plants = side === 'gaps' ? truth.plants : [];
  const lines = relationLines(rec);
  const { facts } = run;

  const subjects = gapSubjectsOf(facts);
  const stored = new Map<string, GapKind>();
  let refused = 0;
  for (const line of lines) {
    const own = new Set<string>();
    for (const [i, gap] of (line.submission.gaps ?? []).entries()) {
      const subject = subjects.get(gap.subject);
      const answer = line.result?.gaps?.items.find((x) => x.index === i)?.result;
      const counts =
        answer === undefined
          ? gap.subject.startsWith(`${line.modelKey}#`) && subject !== undefined && !own.has(subject)
          : answer === 'stored';
      if (!counts || subject === undefined || !isKind(gap.kind)) {
        refused++;
        continue;
      }
      own.add(subject);
      stored.set(subject, gap.kind);
    }
  }

  const processOf = new Map<string, string>();
  const known = new Set<string>();
  for (const m of facts.models) {
    for (const f of m.facts) {
      known.add(f.ref);
      if (f.processId !== null) processOf.set(f.ref, `${f.modelKey}#${f.processId}`);
    }
  }
  const proposed = new Set<string>();
  for (const line of lines) {
    for (const [i, item] of line.submission.relations.entries()) {
      const answered = line.result?.items.find((x) => x.index === i)?.result;
      if (invalidProposal(item, answered, known) === null) proposed.add(pairKey(item.from, item.to));
    }
  }
  // The pairs no-linked, over the no-links ReplayScore counts. The tasks of both models may judge a
  // pair, and the lines stand by model, not by time: one `missing-info` among its no-links counts.
  const noLinks = new Map<string, { from: string; to: string; missing: boolean }>();
  for (const line of lines) {
    for (const [i, n] of line.submission.noLinks.entries()) {
      if (line.result?.noLinks?.items.find((x) => x.index === i)?.result.startsWith('invalid:')) continue;
      const key = pairKey(n.from, n.to);
      if (proposed.has(key)) continue;
      const missing = noLinkCode(n.reason ?? '') === MISSING_INFO || (noLinks.get(key)?.missing ?? false);
      noLinks.set(key, { from: n.from, to: n.to, missing });
    }
  }
  const missing = [...noLinks.values()].filter((n) => n.missing);
  /** The refs a missing-info no-link speaks about: its ends and their processes. */
  const missingAt = new Set(missing.flatMap((n) => [n.from, n.to]));
  const missingIn = new Set([...missingAt].map((ref) => processOf.get(ref) ?? ref));
  const isProcess = (ref: string) => processOf.get(ref) === ref;

  const refsOf = (g: { subject: string; also: readonly string[] }) => [g.subject, ...g.also].map((r) => subjects.get(r) ?? r);
  const plantRows = plants.map((plant): PlantRow => {
    const kinds = refsOf(plant).flatMap((r) => stored.get(r) ?? []);
    const byGap = kinds.some((k) => plant.kinds.includes(k));
    const byNoLink = missingAt.has(plant.subject) || (isProcess(plant.subject) && missingIn.has(plant.subject));
    return {
      id: plant.id,
      type: plant.type,
      subject: plant.subject,
      counts: plant.counts,
      by: byGap ? 'gap' : byNoLink ? 'no-link' : null,
      linked: !byGap && !byNoLink && plant.lost_pairs.some((l) => proposed.has(pairKey(l.from, l.to))),
      otherKind: byGap ? null : (kinds[0] ?? null),
    };
  });

  const fits = (list: readonly { subject: string; also: readonly string[]; kinds: readonly GapKind[] }[]) => {
    const kindsAt = new Map<string, readonly GapKind[]>(list.flatMap((g) => refsOf(g).map((r) => [r, g.kinds] as const)));
    return (subject: string, kind: GapKind) => kindsAt.get(subject)?.includes(kind) ?? false;
  };
  const planted = fits(plants);
  const isNatural = fits(truth.natural);
  const lostEnds = new Set<string>(plants.flatMap((p) => p.lost_pairs.flatMap((l) => [l.from, l.to])));
  const tally = (rows: readonly PlantRow[]) => ({ listed: rows.length, reported: rows.filter((p) => p.by !== null).length });
  const counted = tally(plantRows.filter((p) => p.counts));
  const repeats = askedByCode({ facts, findings: run.rules.findings, candidates: run.candidates });
  let neutral = 0;
  const wrong: GapRow[] = [];
  for (const [subject, kind] of stored) {
    if (planted(subject, kind) || isNatural(subject, kind)) continue;
    // A plant's own subject is never neutral: there the kind does not fit.
    if (PARTNER_KINDS.includes(kind) && lostEnds.has(subject) && !plants.some((p) => refsOf(p).includes(subject))) neutral++;
    else wrong.push({ kind, subject, repeats: repeats(kind, subject) });
  }

  return {
    file: rec.path,
    procedure: rec.procedure,
    agent: rec.agent,
    llmModel: rec.llmModel,
    landscape: rec.landscape,
    split: 'dev',
    gapLandscape: name,
    base: truth.base,
    side,
    gaps: stored.size,
    refused,
    repeating: [...stored].filter(([subject, kind]) => repeats(kind, subject)).length,
    plants: plantRows,
    plantsCounted: counted.listed,
    plantsReported: counted.reported,
    plantsLinked: plantRows.filter((p) => p.counts && p.linked).length,
    notCounted: tally(plantRows.filter((p) => !p.counts)),
    natural: {
      listed: truth.natural.length,
      reported: truth.natural.filter((n) => refsOf(n).some((r) => n.kinds.some((k) => stored.get(r) === k))).length,
    },
    neutral,
    false: wrong.sort((a, b) => (a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : 0)),
    missingInfo: { pairs: missing.length, noLinks: noLinks.size },
    shared: { found: [...sharedPairs].filter((p) => proposed.has(p)).length, pairs: sharedPairs.size },
  };
}
