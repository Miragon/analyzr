// Tests for scoring gaps (src/gap-score.ts, gap-gate.ts, gap-report.ts) on
// synthetic recordings of nordwind-gaps and nordwind-handel: a plant reported
// by a gap and by a missing-info no-link, plants that do not count, natural,
// neutral and false gaps, refused ones, empty denominators; the gate (open,
// pass, fail, incomplete, its limits, over the counting plants only); eval:replay and eval:live on a temporary recordings directory;
// and a synthetic holdout, for which no gap number may appear anywhere.
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

import { GAP_KINDS, type GapKind } from '@analyzr/contracts';

import { CORPUS_DIR, GAPS_DIR } from '../src/corpus.ts';
import { GAP_THRESHOLDS, formatGapGate, gapGates, type GapThresholds } from '../src/gap-gate.ts';
import { gapReport, gapScoreLine, renderGapSections } from '../src/gap-report.ts';
import { gapLandscapeOf, noLinkCode, scoreGaps, speaksOfGaps, type GapLandscape, type GapScore } from '../src/gap-score.ts';
import { askedByCode, gapSubjectsOf } from '../src/gap-subjects.ts';
import { loadGapTruth } from '../src/gap-truth.ts';
import { runLandscape, type LandscapeRun } from '../src/landscape.ts';
import { landscapeDir } from '../src/recordings.ts';
import { renderReplayMarkdown, replayView } from '../src/replay-report.ts';
import { scoreRecording } from '../src/replay-score.ts';
import { replay, runReplay } from '../src/replay.ts';
import { recording, writeRecordings, type Run } from './support/gap-recordings.ts';

const GAPS = 'nordwind-gaps';
const BASE = 'nordwind-handel';

const SHIPPING = 'logistik/shipping';
const ORDER = 'vertrieb/order-handling';
const REKLAMATION = 'service/reklamation';
const BRIEF = 'finanzen/briefversand';
const WARE = 'lager/wareneingang';
const REQUISITION = 'einkauf/bestellanforderung';
/** The pair of doc-zahlungslauf. */
const PAYMENT = {
  from: 'finanzen/lieferantenrechnung#Event_VorgezogeneZahlungAngefordert',
  to: 'finanzen/zahlungslauf#Start_EilzahlungAngefordert',
};

let gapRun: LandscapeRun;
let baseRun: LandscapeRun;
let landscape: GapLandscape;
let tmp: string;

before(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), 'analyzr-gap-score-'));
  gapRun = await runLandscape(path.join(GAPS_DIR, GAPS));
  baseRun = await runLandscape(path.join(CORPUS_DIR, BASE));
  const truth = await loadGapTruth(path.join(GAPS_DIR, GAPS));
  assert.ok(truth);
  landscape = gapLandscapeOf(truth, gapRun);
});
after(() => rm(tmp, { recursive: true, force: true }));

const onGaps = (tasks: Run['tasks'], over: Partial<Run> = {}): GapScore =>
  scoreGaps(recording({ landscape: GAPS, tasks, ...over }), gapRun, landscape);
const onBase = (tasks: Run['tasks'], over: Partial<Run> = {}): GapScore =>
  scoreGaps(recording({ landscape: BASE, tasks, ...over }), baseRun, landscape);
const reported = (s: GapScore) => s.plants.flatMap((p) => (p.by === null ? [] : [`${p.id} ${p.by}`]));

// ------------------------------------------------------------------ scorer

test('a plant is reported by a gap of a fitting kind on its subject, the pool counting as well', () => {
  const s = onGaps([
    [BRIEF, { gaps: [['missing-documentation', `${BRIEF}#Process_Briefversand`]] }],
    [SHIPPING, { gaps: [['missing-partner', `${SHIPPING}#Participant_CustomerCommunications`]] }],
    [ORDER, { gaps: [['unknown-call-target', `${ORDER}#Call_ShipOrder`]] }],
  ]);
  assert.deepEqual(reported(s), ['doc-briefversand gap', 'call-ship-order gap', 'partner-kundenbenachrichtigung gap']);
  assert.deepEqual([s.gaps, s.false], [3, []]);
  // The pool of a process stands for the process: here it is no plant's, so the gap is false.
  const pool = onGaps([[SHIPPING, { gaps: [['missing-documentation', `${SHIPPING}#Participant_Shipping`]] }]]);
  assert.deepEqual(pool.false.map((g) => g.subject), [`${SHIPPING}#Process_Shipping`]);
});

test('a plant whose pair the agent proposed all the same is shown apart, in the score and the gate, and is still not reported', () => {
  const [lost] = landscape.truth.plants.find((p) => p.id === 'message-ruecksendung')?.lost_pairs ?? [];
  assert.ok(lost);
  const pair = ['message', lost.from, lost.to] as const;
  const s = onGaps([[REKLAMATION, { relations: [pair] }]]);
  assert.deepEqual([s.plantsReported, s.plantsLinked, s.plantsCounted], [0, 1, 8]);
  assert.match(gapScoreLine(s), /: planted reported 0\/8, 1 more linked, also 0\/6 not counted; /);
  const [gate] = gapGates([s, onBase([[ORDER, {}]])]);
  assert.deepEqual([gate?.plantsReported.count, gate?.plantsLinked], [0, 1]);
  const md = renderGapSections({ scores: [s], gate: gate ? [gate] : [] }).join('\n');
  assert.match(md, /- message-ruecksendung \(message-name\) .*: not reported, its pair proposed all the same\n/);

  // Reported as well, it is a hit and nothing else.
  const both = onGaps([[REKLAMATION, { relations: [pair], gaps: [['missing-partner', lost.from]] }]]);
  assert.deepEqual([both.plantsReported, both.plantsLinked], [1, 0]);
});

test('a plant that does not count is no hit when reported, and no false gap either', () => {
  const s = onGaps([
    [BRIEF, { gaps: [['missing-documentation', `${BRIEF}#Process_Briefversand`]] }],
    [SHIPPING, { gaps: [['missing-partner', `${SHIPPING}#Event_ShipmentDispatched`]] }],
    ['finanzen/zahlungslauf', { noLinks: [[PAYMENT.from, PAYMENT.to, 'missing-info: was eine Eilzahlung ist']] }],
    [ORDER, { gaps: [['unknown-call-target', `${ORDER}#Call_ShipOrder`]] }],
  ]);
  assert.deepEqual(reported(s), [
    'doc-zahlungslauf no-link',
    'doc-briefversand gap',
    'message-shipment-dispatched gap',
    'call-ship-order gap',
  ]);
  assert.deepEqual([s.plantsReported, s.plantsCounted, s.notCounted, s.false], [1, 8, { listed: 6, reported: 3 }, []]);
  assert.match(gapScoreLine(s), /: planted reported 1\/8, 0 more linked, also 3\/6 not counted; 3 gaps, 0 false /);

  const [gate] = gapGates([s, onGaps([[ORDER, {}]]), onBase([[ORDER, {}]])]);
  assert.deepEqual([gate?.plantsReported.count, gate?.plantsReported.of], [1, 16]);
  assert.deepEqual(gate?.notCounted, { listed: 12, reported: 3 });
  const md = renderGapSections({ scores: [s], gate: gate ? [gate] : [] }).join('\n');
  assert.match(md, /- doc-briefversand \(documentation\) .*: reported, does not count\n/);
  assert.match(md, /- doc-wareneingang \(documentation\) .*: not reported, does not count\n/);
  assert.match(md, /- message-ruecksendung \(message-name\) .*: missed\n/);

  // The base has the documentation, so there the same gap is false.
  const base = onBase([[BRIEF, { gaps: [['missing-documentation', `${BRIEF}#Process_Briefversand`]] }]]);
  assert.deepEqual([base.plantsCounted, base.notCounted, base.false.length], [0, { listed: 0, reported: 0 }, 1]);
});

test('a gap of a kind that does not fit reports no plant and is false, whether the plant counts or not', () => {
  const s = onGaps([
    [BRIEF, { gaps: [['possible-duplicate', `${BRIEF}#Process_Briefversand`]] }],
    [ORDER, { gaps: [['ambiguous-name', `${ORDER}#Call_ShipOrder`]] }],
  ]);
  assert.deepEqual([s.plantsReported, s.notCounted.reported], [0, 0]);
  assert.equal(s.plants.find((p) => p.id === 'call-ship-order')?.otherKind, 'ambiguous-name');
  assert.equal(s.plants.find((p) => p.id === 'doc-briefversand')?.otherKind, 'possible-duplicate');
  assert.deepEqual(s.false, [
    { kind: 'possible-duplicate', subject: `${BRIEF}#Process_Briefversand`, repeats: false },
    { kind: 'ambiguous-name', subject: `${ORDER}#Call_ShipOrder`, repeats: false },
  ]);
});

test('a start without a label is reported at the start or at its process, which is where „Offene Fragen“ asks it', () => {
  for (const [model, process] of [
    ['controlling/management-reporting', 'Process_ManagementReporting'],
    ['einkauf/lieferantenanlage', 'Process_Lieferantenanlage'],
  ] as const) {
    for (const subject of ['StartEvent_1', process]) {
      const s = onGaps([[model, { gaps: [['unknown-trigger', `${model}#${subject}`]] }]]);
      const plant = s.plants.find((p) => p.subject === `${model}#StartEvent_1`);
      assert.deepEqual([plant?.by, s.plantsReported, s.false], ['gap', 1, []], subject);
    }
  }
});

test('every kind that joins a question of analyzr itself at a listed subject fits there, or is excepted with a reason', () => {
  const exceptions = [
    // The message has a clear name; who receives or sends it is what nobody tells.
    'marketplace-rejection: ambiguous-name at vertrieb/marketplace-order-import#End_OrderRejected',
    'returned-direct-debit: ambiguous-name at finanzen/forderungsmanagement#Start_RuecklastschriftEingegangen',
    'unlock-customer: ambiguous-name at finanzen/zahlungseingang#Task_KundensperreAufheben',
    // Another fact, which the plant doc-customer-account-lock asks for.
    'unlock-customer: missing-documentation at partner/customer-account-lock#Process_CustomerAccountLock',
  ];
  const found = new Set<string>();
  for (const [run, listed] of [
    [gapRun, [...landscape.truth.plants, ...landscape.truth.natural]],
    [baseRun, landscape.truth.natural],
  ] as const) {
    const subjects = gapSubjectsOf(run.facts);
    const asked = askedByCode({ facts: run.facts, findings: run.rules.findings, candidates: run.candidates });
    for (const g of listed) {
      for (const ref of [g.subject, ...g.also]) {
        for (const kind of GAP_KINDS) {
          if (asked(kind, subjects.get(ref) ?? ref) && !g.kinds.includes(kind)) found.add(`${g.id}: ${kind} at ${ref}`);
        }
      }
    }
  }
  assert.deepEqual([...found].sort(), exceptions);
});

test('no natural gap lies at the subject of a plant that counts, where one of the two would replace the other', () => {
  // The server stores one gap per subject. A pool and its process are one, hence the lookup.
  const subjects = gapSubjectsOf(gapRun.facts);
  const { plants, natural } = landscape.truth;
  const refs = [...plants.filter((p) => p.counts), ...natural].flatMap((g) => [g.subject, ...g.also]).map((r) => subjects.get(r) ?? r);
  assert.deepEqual(refs.filter((r, i) => refs.indexOf(r) !== i), []);
});

test('a missing-info no-link reports a plant: at its subject, for a process anywhere inside it', () => {
  const s = onGaps([
    [
      REKLAMATION,
      {
        noLinks: [
          [`${REKLAMATION}#Task_RuecksendungVeranlassen`, 'service/returns#Start_ReturnRequested', 'missing-info: Nachricht ohne Namen'],
          // Inside goods receipt, whose documentation was removed; the other end is no plant.
          [`${REQUISITION}#Event_BestellungAusgeloest`, `${WARE}#Start_BestellungAusgeloest`, ' Missing-Info : was der Wareneingang tut'],
          // Another code, and no code, report nothing.
          ['finanzen/mahnwesen#End_KundeGesperrt', 'partner/customer-account-lock#Start_CustomerBlocked', 'no-evidence: nichts belegt'],
          ['finanzen/gutschrift#End_GutschriftErstellt', 'service/returns#Task_AwaitCreditNote', 'Der Name fehlt'],
        ],
      },
    ],
  ]);
  assert.deepEqual(reported(s), ['doc-wareneingang no-link', 'message-ruecksendung no-link']);
  assert.deepEqual([s.gaps, s.missingInfo], [0, { pairs: 2, noLinks: 4 }]);
  // The event of an element-level plant is not its process: a no-link elsewhere in the process is no hit.
  const elsewhere = onGaps([
    [SHIPPING, { noLinks: [[`${SHIPPING}#Event_ShipmentDispatched`, 'finanzen/rechnungsstellung#Start_LieferungVersendet', 'missing-info: x']] }],
  ]);
  assert.deepEqual(reported(elsewhere), ['message-shipment-dispatched no-link']);
});

test('a pair the run also proposes is no missing-info no-link, as for the no-links of the replay score', () => {
  const run: Run = {
    landscape: GAPS,
    tasks: [
      [REKLAMATION, { noLinks: [[`${REKLAMATION}#Task_RuecksendungVeranlassen`, 'service/returns#Start_ReturnRequested', 'missing-info: x']] }],
      ['service/returns', { relations: [['message', `${REKLAMATION}#Task_RuecksendungVeranlassen`, 'service/returns#Start_ReturnRequested']] }],
      [WARE, { noLinks: [[`${REQUISITION}#Event_BestellungAusgeloest`, `${WARE}#Start_BestellungAusgeloest`, 'no-evidence: x']] }],
    ],
  };
  const s = scoreGaps(recording(run), gapRun, landscape);
  assert.deepEqual([s.missingInfo, s.plantsReported], [{ pairs: 0, noLinks: 1 }, 0]);
  assert.equal(s.missingInfo.noLinks, scoreRecording(recording(run), gapRun).noLinks.pairs);
});

test('of a pair two models judged, one missing-info no-link counts, whichever model comes first', () => {
  const pair = [`${REKLAMATION}#Task_RuecksendungVeranlassen`, 'service/returns#Start_ReturnRequested'] as const;
  const codes = ['missing-info: x', 'no-evidence: x'] as const;
  for (const [first, second] of [codes, codes.toReversed()] as const) {
    const s = onGaps([
      [REKLAMATION, { noLinks: [[...pair, first ?? '']] }],
      ['service/returns', { noLinks: [[...pair, second ?? '']] }],
    ]);
    assert.deepEqual([s.missingInfo, reported(s)], [{ pairs: 1, noLinks: 1 }, ['message-ruecksendung no-link']]);
  }
});

test('what the server refused counts nowhere: neither a proposal on a shared pair nor a no-link', () => {
  const s = onGaps([
    [
      REKLAMATION,
      {
        relations: [
          ['message', `${REKLAMATION}#Task_GutschriftAnfordern`, 'finanzen/gutschrift#Start_GutschriftAngefordert', 'invalid:confidence-out-of-range'],
          ['message', 'finanzen/gutschrift#End_GutschriftErstellt', `${REKLAMATION}#Event_GutschriftErstellt`],
        ],
        noLinks: [
          [`${REKLAMATION}#Task_RuecksendungVeranlassen`, 'service/returns#Start_ReturnRequested', 'missing-info: x', 'invalid:type-mismatch'],
          [`${REKLAMATION}#Task_AntwortSenden`, `${REQUISITION}#Event_AntwortErhalten`, 'generic-name: Antwort'],
        ],
      },
    ],
  ]);
  assert.deepEqual([s.shared.found, s.missingInfo, s.plantsReported], [1, { pairs: 0, noLinks: 1 }, 0]);
});

test('natural gaps are not false, on either landscape; a neutral one lies at the other end of a lost pair', () => {
  const tasks: Run['tasks'] = [
    [ORDER, { gaps: [['unknown-call-target', `${ORDER}#Call_FraudCheck`], ['missing-documentation', `${ORDER}#Task_SendRejection`]] }],
    // `also` of the duplicated approval, and its call.
    ['einkauf/bestellfreigabe', { gaps: [['possible-duplicate', 'einkauf/bestellfreigabe#Process_Bestellfreigabe']] }],
    [REQUISITION, { gaps: [['unknown-call-target', `${REQUISITION}#Call_Bestellfreigabe`]] }],
    // The receiver of the removed message: nothing was removed there, but it lost its sender too.
    ['service/returns', { gaps: [['missing-partner', 'service/returns#Start_ReturnRequested']] }],
  ];
  const gaps = onGaps(tasks);
  assert.deepEqual([gaps.gaps, gaps.neutral, gaps.natural], [5, 1, { listed: 15, reported: 2 }]);
  assert.deepEqual(gaps.false.map((g) => g.subject), [`${ORDER}#Task_SendRejection`]);
  // It lost its sender, not its documentation.
  const other = onGaps([['service/returns', { gaps: [['missing-documentation', 'service/returns#Start_ReturnRequested']] }]]);
  assert.deepEqual([other.neutral, other.false.length], [0, 1]);
  // At a plant's own subject a kind either fits or is wrong, also one that would be neutral at the other end.
  const own = onGaps([[REKLAMATION, { gaps: [['unknown-trigger', `${REKLAMATION}#Task_RuecksendungVeranlassen`]] }]]);
  assert.deepEqual([own.neutral, own.plantsReported, own.false.length], [0, 0, 1]);
  // On the complete landscape the return's sender is there, so the same gap is false.
  const base = onBase(tasks);
  assert.deepEqual([base.gaps, base.neutral, base.plants, base.natural.reported], [5, 0, [], 2]);
  assert.deepEqual(base.false.map((g) => g.subject), ['service/returns#Start_ReturnRequested', `${ORDER}#Task_SendRejection`]);
});

test('where the partner of a natural gap is known, only the open fact fits', () => {
  const falseOn = (score: typeof onBase, kind: GapKind) =>
    [`${REQUISITION}#End_NeuerLieferantBenoetigt`, `${ORDER}#Call_PickAndPack`, 'service/ersatzlieferung#Call_ErsatzwareKommissionieren'].filter(
      (subject) => score([[subject.slice(0, subject.indexOf('#')), { gaps: [[kind, subject]] }]]).false.length > 0,
    ).length;
  assert.deepEqual([falseOn(onBase, 'other'), falseOn(onGaps, 'other')], [0, 0]);
  // The requisition starts the onboarding, the calls reach picking.
  assert.equal(falseOn(onBase, 'missing-partner'), 3);
  // Without the onboarding's label the requisition did lose its partner: neutral.
  assert.equal(falseOn(onGaps, 'missing-partner'), 2);
});

test('a message with a clear name lacks its partner, not a name', () => {
  for (const subject of [
    'finanzen/zahlungseingang#Task_KundensperreAufheben',
    'vertrieb/marketplace-order-import#End_OrderRejected',
    'finanzen/forderungsmanagement#Start_RuecklastschriftEingegangen',
  ]) {
    const model = subject.slice(0, subject.indexOf('#'));
    const said = (kind: GapKind) => onBase([[model, { gaps: [[kind, subject]] }]]);
    assert.deepEqual([said('missing-partner').false, said('other').false], [[], []], subject);
    assert.deepEqual(said('ambiguous-name').false, [{ kind: 'ambiguous-name', subject, repeats: true }]);
  }
});

test('false gaps that repeat a question of analyzr itself are counted apart', () => {
  const s = onBase([
    // The bank's payment file (no partner) and the customer's pool: asked by code, and nobody has to be asked.
    ['finanzen/zahlungslauf', { gaps: [['missing-partner', 'finanzen/zahlungslauf#Task_ZahlungsdateiUebermitteln']] }],
    [ORDER, { gaps: [['external-party-unclear', `${ORDER}#Participant_Customer`], ['ambiguous-name', `${ORDER}#Call_PickAndPack`]] }],
    // A natural one that code asks too: repeated, not false.
    ['finanzen/forderungsmanagement', { gaps: [['unknown-call-target', 'finanzen/forderungsmanagement#Call_Inkasso']] }],
  ]);
  assert.deepEqual([s.gaps, s.repeating], [4, 3]);
  assert.deepEqual(s.false.map((g) => [g.subject, g.repeats]), [
    ['finanzen/zahlungslauf#Task_ZahlungsdateiUebermitteln', true],
    [`${ORDER}#Call_PickAndPack`, false],
    [`${ORDER}#Participant_Customer`, true],
  ]);
  assert.match(gapScoreLine(s), /: 4 gaps, 3 false \(2 asked by code already\); missing-info 0\/0 no-links; shared pairs 0\/31$/);
});

test('counts the gaps the server stored, the newest per subject; checks an unsubmitted line itself', () => {
  const at = `${ORDER}#Call_FraudCheck`;
  const s = onBase([
    [ORDER, { gaps: [['ambiguous-name', at], ['other', at, 'duplicate'], ['other', `${ORDER}#Nope`, 'invalid:unknown-ref']] }],
    // A later analysis of the same model takes the subject over.
    [ORDER, { gaps: [['unknown-call-target', at]] }],
  ]);
  assert.deepEqual([s.gaps, s.refused, s.false], [1, 2, []]);
  const dry = onBase([
    [ORDER, { dryRun: true, gaps: [['unknown-call-target', at], ['other', at], ['other', `${ORDER}#Nope`], ['other', `${BRIEF}#Process_Briefversand`]] }],
  ]);
  assert.deepEqual([dry.gaps, dry.refused, dry.false], [1, 3, []]);
});

test('recall over the shared pairs counts the proposals on the 31 pairs both landscapes require', () => {
  const tasks: Run['tasks'] = [
    [
      'vertrieb/marketplace-order-import',
      {
        relations: [
          ['message', 'vertrieb/marketplace-order-import#Event_ForwardOrder', `${ORDER}#Start_OrderReceived`],
          // Lost its evidence, so it is on neither side.
          ['message', `${SHIPPING}#Event_ShipmentDispatched`, 'finanzen/rechnungsstellung#Start_LieferungVersendet'],
        ],
      },
    ],
  ];
  assert.deepEqual([onGaps(tasks).shared, onBase(tasks).shared], [{ found: 1, pairs: 31 }, { found: 1, pairs: 31 }]);
});

test('reads the code of a no-link as the server does', () => {
  assert.deepEqual(
    ['missing-info: x', ' Missing-Info : x', 'missing-info', 'Kein Beleg: x', '1a: x'].map(noLinkCode),
    ['missing-info', 'missing-info', null, null, null],
  );
  assert.equal(speaksOfGaps(recording({ landscape: BASE, tasks: [[ORDER, {}]] })), false);
  assert.equal(speaksOfGaps(recording({ landscape: BASE, tasks: [[ORDER, { gaps: [] }]] })), true);
  assert.equal(speaksOfGaps(recording({ landscape: BASE, tasks: [[ORDER, { noLinks: [['a#b', 'c#d', 'missing-info: x']] }]] })), true);
});

// -------------------------------------------------------------------- gate

const OPEN: GapThresholds = { ...GAP_THRESHOLDS, confirmed: false };

/** A synthetic score with what the gate reads. */
function score(side: 'gaps' | 'base', agent: string, over: Partial<GapScore> = {}): GapScore {
  // Eight plants that count, seven of them reported, and six that do not, two reported.
  const [counted, notCounted] = side === 'gaps' ? [8, 6] : [0, 0];
  const where = side === 'gaps' ? GAPS : BASE;
  return {
    file: `p@1.0.0/${agent}/m/${where}.jsonl`,
    procedure: 'p@1.0.0',
    agent,
    llmModel: 'm',
    landscape: where,
    split: 'dev',
    gapLandscape: GAPS,
    base: BASE,
    side,
    gaps: 0,
    refused: 0,
    repeating: 0,
    plants: Array.from({ length: counted + notCounted }, (_, i) => ({
      id: `p${i}`,
      type: 'documentation',
      subject: `a#P${i}`,
      counts: i < counted,
      by: null,
      linked: false,
      otherKind: null,
    })),
    plantsCounted: counted,
    plantsReported: counted === 0 ? 0 : 7,
    plantsLinked: counted === 0 ? 0 : 1,
    notCounted: { listed: notCounted, reported: notCounted === 0 ? 0 : 2 },
    natural: { listed: 15, reported: 0 },
    neutral: 0,
    false: [],
    missingInfo: { pairs: 0, noLinks: 0 },
    shared: { found: 20, pairs: 31 },
    ...over,
  };
}
const three = (side: 'gaps' | 'base', over: Partial<GapScore> = {}) => ['a-1', 'a-2', 'a-3'].map((a) => score(side, a, over));
const falseOnes = (n: number): Pick<GapScore, 'false'> => ({
  false: Array.from({ length: n }, (_, i) => ({ kind: 'other' as const, subject: `a#E${i}`, repeats: false })),
});

test('the owner’s thresholds: at least 80 % planted reported or linked, at most 15 % false, 10 % missing-info, 5 points', () => {
  assert.deepEqual(GAP_THRESHOLDS, { confirmed: true, plantsNoticed: 0.8, falseGaps: 0.15, missingInfo: 0.1, recallDrop: 0.05 });
});

test('with open thresholds a gate neither passes nor fails, whatever the runs say', () => {
  for (const scores of [
    [...three('gaps'), ...three('base')],
    [...three('gaps', { plantsReported: 0 }), ...three('base', { gaps: 2, ...falseOnes(2) })],
    [score('gaps', 'a-1')],
  ]) {
    const [gate] = gapGates(scores, OPEN);
    assert.equal(gate?.status, 'open');
    assert.match(formatGapGate(gate), /: thresholds open; /);
  }
  // What a confirmed gate would complain about is shown all the same.
  const [gate] = gapGates([...three('gaps', { plantsReported: 0 }), ...three('base')], OPEN);
  assert.deepEqual(gate?.missed, ['planted gaps reported or linked 3/24 (12.5 %), at least 80 % wanted']);
});

test('a gate passes at three runs on each landscape, incomplete below, fails on a missed limit', () => {
  const [pass] = gapGates([...three('gaps'), ...three('base')]);
  assert.deepEqual([pass?.status, pass?.runs, pass?.missed, pass?.incomplete], ['pass', { gaps: 3, base: 3 }, [], []]);
  // Three times 7 of the 8 plants that count; the others are shown apart.
  assert.deepEqual(pass?.plantsReported, { count: 21, of: 24, ratio: 21 / 24 });
  assert.deepEqual(pass?.notCounted, { listed: 18, reported: 6 });
  // Whoever finds the pair has no gap to report: the eighth, linked all the same, is noticed too.
  assert.deepEqual([pass?.plantsLinked, pass?.plantsNoticed], [3, { count: 24, of: 24, ratio: 1 }]);
  assert.equal(pass?.files.length, 6);

  const [two] = gapGates([...three('gaps').slice(1), ...three('base')]);
  assert.deepEqual([two?.status, two?.incomplete], ['incomplete', ['2 of 3 runs on nordwind-gaps']]);
  const [none] = gapGates(three('base'));
  assert.deepEqual([none?.status, none?.plantsReported.ratio, none?.recall.drop], ['incomplete', null, null]);

  // Reporting every plant that does not count makes up for none that does.
  const six = { plantsReported: 6, plantsLinked: 0, notCounted: { listed: 6, reported: 6 } };
  const [fail] = gapGates([...three('gaps', six), ...three('base')]);
  assert.deepEqual([fail?.status, fail?.missed], ['fail', ['planted gaps reported or linked 18/24 (75.0 %), at least 80 % wanted']]);
  // As the first live runs had it (M6 S7): six reported, the other two linked.
  assert.equal(gapGates([...three('gaps', { ...six, plantsLinked: 2 }), ...three('base')])[0]?.status, 'pass');
});

test('each limit holds at its bound, over the counts of all runs', () => {
  const missed = (gaps: Partial<GapScore>, base: Partial<GapScore>) => gapGates([...three('gaps', gaps), ...three('base', base)])[0]?.missed;
  assert.deepEqual(missed({}, { gaps: 20, ...falseOnes(3) }), []);
  assert.deepEqual(missed({}, { gaps: 19, ...falseOnes(3) }), ['false gaps 9/57 (15.8 %), at most 15 % allowed']);
  assert.deepEqual(missed({}, { missingInfo: { pairs: 1, noLinks: 10 } }), []);
  assert.deepEqual(missed({}, { missingInfo: { pairs: 1, noLinks: 9 } }), ['missing-info no-links 3/27 (11.1 %), at most 10 % allowed']);
  // A gap that repeats a question of code is false like any other: shown apart, not left out.
  const repeating = { false: falseOnes(3).false.map((g) => ({ ...g, repeats: true })) };
  assert.deepEqual(missed({}, { gaps: 19, ...repeating }), ['false gaps 9/57 (15.8 %), at most 15 % allowed']);
  // Five points of 40 pairs are two; a better recall on the gap landscape is fine.
  const pairs = (found: number) => ({ shared: { found, pairs: 40 } });
  assert.deepEqual(missed(pairs(28), pairs(30)), []);
  assert.deepEqual(missed(pairs(27), pairs(30)), ['recall over the shared pairs 7.5 points lower, at most 5 allowed']);
  assert.deepEqual(missed(pairs(40), pairs(30)), []);
  // A run with one false gap of one does not outweigh two with twenty right ones.
  const [first, ...rest] = three('base', { gaps: 20 });
  assert.ok(first);
  const [pooled] = gapGates([...three('gaps'), { ...first, gaps: 1, ...falseOnes(1) }, ...rest]);
  assert.deepEqual([pooled?.falseGaps.count, pooled?.falseGaps.of, pooled?.status], [1, 41, 'pass']);
});

test('without any gap or no-link nothing is false; the simulation agent is no live run; one gate per version and model', () => {
  const [gate] = gapGates([...three('gaps'), ...three('base')]);
  assert.deepEqual([gate?.falseGaps, gate?.missingInfo], [{ count: 0, of: 0, ratio: null }, { count: 0, of: 0, ratio: null }]);
  assert.match(formatGapGate(gate ?? assert.fail()), /false 0\/0 \(–\), missing-info 0\/0 \(–\)/);
  assert.deepEqual(gapGates([score('gaps', 'agent-sim'), score('base', 'agent-sim')]), []);
  assert.deepEqual(
    gapGates([score('gaps', 'a'), score('gaps', 'a', { llmModel: 'n' }), score('gaps', 'a', { procedure: 'p@1.1.0' })]).map((g) => [g.procedure, g.llmModel]),
    [['p@1.0.0', 'm'], ['p@1.0.0', 'n'], ['p@1.1.0', 'm']],
  );
});

// ------------------------------------------------------- eval:replay, lookup

/** Three live runs on each landscape: two plants (one does not count) and a false gap on nordwind-gaps, a natural and a false one on nordwind-handel. */
const RUNS: Run[] = ['cc-1', 'cc-2', 'cc-3'].flatMap((agent): Run[] => [
  {
    landscape: GAPS,
    agent,
    tasks: [
      [BRIEF, { gaps: [['missing-documentation', `${BRIEF}#Process_Briefversand`]] }],
      [ORDER, { gaps: [['unknown-call-target', `${ORDER}#Call_ShipOrder`], ['other', `${ORDER}#Task_SendRejection`]] }],
    ],
  },
  {
    landscape: BASE,
    agent,
    tasks: [[ORDER, { gaps: [['unknown-call-target', `${ORDER}#Call_FraudCheck`], ['other', `${ORDER}#Task_SendRejection`]] }]],
  },
]);

test('landscapeDir finds a gap landscape only where asked to, the corpus first', async () => {
  assert.equal(await landscapeDir(CORPUS_DIR, GAPS, GAPS_DIR), path.join(GAPS_DIR, GAPS));
  assert.equal(await landscapeDir(CORPUS_DIR, BASE, GAPS_DIR), path.join(CORPUS_DIR, BASE));
  assert.equal(await landscapeDir(CORPUS_DIR, BASE, CORPUS_DIR), path.join(CORPUS_DIR, BASE));
  await assert.rejects(landscapeDir(CORPUS_DIR, GAPS), /no landscape nordwind-gaps in /);
  await assert.rejects(landscapeDir(CORPUS_DIR, 'atlantis', GAPS_DIR), /no landscape atlantis in .* or /);
  await assert.rejects(landscapeDir(CORPUS_DIR, GAPS, path.join(tmp, 'absent')), /no landscape nordwind-gaps in /);
});

test('eval:replay scores a recording of nordwind-gaps, with the gap sections and the gate', async () => {
  const dir = path.join(tmp, 'rec');
  await writeRecordings(dir, RUNS);
  const report = await replay(dir);
  assert.deepEqual(report.recordings.map((r) => r.landscape), [GAPS, BASE, GAPS, BASE, GAPS, BASE]);
  assert.ok(report.gaps);
  assert.equal(report.gaps.scores.length, 6);
  const [gate] = report.gaps.gate;
  assert.deepEqual(
    [gate?.status, gate?.plantsReported.count, gate?.plantsReported.of, gate?.falseGaps.count, gate?.falseGaps.of],
    ['fail', 3, 24, 3, 6],
  );
  // The derived landscape says nothing about auto-accept rules; its ordinary score and live gate stay.
  assert.deepEqual(new Set(report.autoAcceptWhatIf?.relations.map((w) => w.landscape)), new Set([BASE]));
  assert.deepEqual(report.liveGate.map((g) => g.landscape), [GAPS, BASE]);

  const md = renderReplayMarkdown(report);
  assert.equal(renderReplayMarkdown(await replay(dir)), md);
  assert.match(md, /\n## Gaps\n/);
  assert.match(md, /\| analyzr-relations@9\.0\.0 \/ cc-1 \/ claude-model-a \/ nordwind-gaps \| 1\/8 \(12\.5 %\) \| 0 \| 1\/6 \| 3 \| 0 \| 0\/15 \| 0 \| 1\/3 \(33\.3 %\) \| 0 \| 0\/0 \(–\) \| 0\/31 \(0\.0 %\) \|/);
  assert.match(md, /\n## Gap gate\n\n.*\*\*fail\*\* when a limit is missed, else \*\*incomplete\*\* with fewer runs, else \*\*pass\*\*\.\n/);
  assert.match(md, /\| analyzr-relations@9\.0\.0 \/ nordwind-gaps and nordwind-handel \/ claude-model-a \| fail \| 3 \+ 3 \| 3\/24 \(12\.5 %\) \| 0 \| 3\/18 \|/);
  assert.match(md, /- call-ship-order \(call-target\) vertrieb\/order-handling#Call_ShipOrder: reported\n/);
  assert.match(md, /- message-ruecksendung \(message-name\) service\/reklamation#Task_RuecksendungVeranlassen: missed\n/);

  const out: string[] = [];
  const io = { stdout: (t: string) => void out.push(t), stderr: (t: string) => void out.push(t), cwd: tmp };
  assert.equal(await runReplay(['--recordings', 'rec', '--out', 'out'], io), 0, out.join(''));
  assert.match(out.join(''), /^gaps analyzr-relations@9\.0\.0\/cc-1\/claude-model-a\/nordwind-gaps\.jsonl: planted reported 1\/8, 0 more linked, also 1\/6 not counted; 3 gaps, 1 false/m);
  assert.match(out.join(''), /^gap gate .*: FAIL; 3 and 3 runs; planted reported 3\/24 \(12\.5 %\), 0 more linked, also 3\/18 not counted, false 3\/6 \(50\.0 %\)/m);
  const json = JSON.parse(await readFile(path.join(tmp, 'out/replay.json'), 'utf8')) as { gaps?: { gate: { status: string }[] } };
  assert.deepEqual(json.gaps?.gate.map((g) => g.status), ['fail']);
});

test('a version whose recordings never speak of gaps gets no gap section, one that does is scored in all of them', async () => {
  const quiet: Run = { landscape: BASE, agent: 'cc-1', version: '8.0.0', tasks: [[ORDER, { noLinks: [['a#b', 'c#d', 'no-evidence: x']] }]] };
  const dirs = { corpusDir: CORPUS_DIR, gapsDir: GAPS_DIR };
  const runOf = (name: string) => Promise.resolve(name === GAPS ? gapRun : baseRun);
  assert.equal(await gapReport([recording(quiet)], dirs, runOf), null);
  assert.equal(await gapReport([recording(quiet)], { ...dirs, gapsDir: path.join(tmp, 'absent') }, runOf), null);
  // Saying nothing in one run of a version that knows gaps counts: nothing reported, nothing false.
  const silent: Run = { ...quiet, version: '9.0.0', agent: 'cc-2' };
  const report = await gapReport([quiet, silent, ...RUNS.slice(0, 1)].map(recording), dirs, runOf);
  assert.deepEqual(report?.scores.map((s) => [s.agent, s.landscape]), [['cc-2', BASE], ['cc-1', GAPS]]);
  // Only the pair a landscape belongs to.
  assert.equal(await gapReport(RUNS.map(recording), dirs, runOf, 'sample'), null);
  assert.match(renderGapSections({ scores: report?.scores ?? [], gate: [] }).join('\n'), /_No live runs yet\._/);
});

// ----------------------------------------------------------------- holdout

test('no gap number of a holdout, neither when the gap landscape nor when its base is one', async () => {
  const dir = path.join(tmp, 'rec-holdout');
  await writeRecordings(dir, RUNS);
  for (const marked of [BASE, GAPS]) {
    const corpusDir = path.join(tmp, marked, 'corpus');
    const gapsDir = path.join(tmp, marked, 'gaps');
    await cp(path.join(CORPUS_DIR, BASE), path.join(corpusDir, BASE), { recursive: true });
    await cp(path.join(GAPS_DIR, GAPS), path.join(gapsDir, GAPS), { recursive: true });
    const meta = path.join(marked === BASE ? corpusDir : gapsDir, marked, 'landscape.yaml');
    await writeFile(meta, (await readFile(meta, 'utf8')).replace('split: dev', 'split: holdout'));

    const report = await replay(dir, corpusDir, undefined, gapsDir);
    assert.equal(report.gaps, undefined);
    const view = JSON.stringify(replayView(report));
    assert.doesNotMatch(view, /"gaps"|plant|missingInfo|falseGaps/);
    const md = renderReplayMarkdown(report);
    assert.doesNotMatch(md, /## Gaps|Gap gate|planted/);
    const out: string[] = [];
    const io = { stdout: (t: string) => void out.push(t), stderr: (t: string) => void out.push(t), cwd: tmp };
    assert.equal(await runReplay(['--recordings', dir, '--corpus', corpusDir, '--gaps', gapsDir, '--no-write'], io), 0);
    assert.doesNotMatch(out.join(''), /^gap/m);
  }
  const run = { ...baseRun, meta: { ...baseRun.meta, split: 'holdout' as const } };
  assert.throws(() => scoreGaps(recording(RUNS[1] ?? assert.fail()), run, landscape), /is a holdout: its gaps are not scored/);
});
