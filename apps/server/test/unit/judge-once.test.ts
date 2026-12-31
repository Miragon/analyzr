/**
 * Judge each pair once, the pure parts (CONCEPT §3): currency and staleness
 * of a judgement's basis, the human notes (M6 S5b) and the answers to open
 * questions (S7) in it, who judges a candidate or relation pair at a claim,
 * the no-link item checks, and how `judged`, `skip` and `answers` render in
 * the claim input.
 */
import {
  CLAIM_ANSWER_BYTES,
  CLAIM_ANSWER_MIN_CHARS,
  CLAIM_PAIRS,
  CLAIM_PLACEMENT_NOTE_CHARS,
  ClaimInput,
  NO_LINK_INVALID_REASONS,
  type Candidate,
  type DeclaredProcedure,
  type PrincipalId,
  type ProjectFacts,
  type Ref,
} from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import {
  claimAnswers,
  claimInputBytes,
  renderClaimInput,
  wholeAnswers,
  withAnswers,
} from '../../src/domain/claim-input.ts';
import {
  currentPairs,
  heldAssignment,
  isAssignedRelation,
  settledPairs,
  isCurrent,
  lastHumanNotes,
  missingHumanInput,
  noLinkJudgement,
  notedSince,
  overruledProposals,
  pairKey,
  planClaim,
  reopenedPairs,
  sawNotes,
  shownHumanNotes,
  staleFor,
  type Judgement,
  type PartnerTask,
} from '../../src/domain/judgements.ts';
import { validateNoLink } from '../../src/domain/no-links.ts';
import type {
  AssertionRecord,
  PairAssessment,
  PairQuery,
  RelationRecord,
  StoredNoLink,
} from '../../src/domain/ports.ts';
import { NO_ANSWERS } from '../../src/domain/subject-answers.ts';
import { answersAt } from '../support/subject-answers.ts';

const V1: DeclaredProcedure = { id: 'analyzr-relations', version: '0.2.0' };
const V2: DeclaredProcedure = { id: 'analyzr-relations', version: '0.3.0' };
const HEADS = new Map([
  ['a/x', 'hx2'],
  ['b/y', 'hy1'],
]);
const ME = 'prn_00000000000000000000000ME' as PrincipalId;
const YOU = 'prn_0000000000000000000000YOU' as PrincipalId;

const pair = { from: 'a/x#E', to: 'b/y#C' };

describe('the basis of a judgement', () => {
  it('is current while both hashes are the heads and the procedure is the one claims name', () => {
    expect(isCurrent({ ...pair, fromHash: 'hx2', toHash: 'hy1' }, V1, HEADS, V1)).toBe(true);
    expect(isCurrent({ ...pair, fromHash: 'hx1', toHash: 'hy1' }, V1, HEADS, V1)).toBe(false);
    expect(isCurrent({ ...pair, fromHash: 'hx2', toHash: 'hy1' }, V2, HEADS, V1)).toBe(false);
    // Before 0.2.0 no basis was recorded; a deleted model has no head.
    expect(isCurrent({ ...pair, fromHash: null, toHash: 'hy1' }, V1, HEADS, V1)).toBe(false);
    expect(
      isCurrent({ from: 'a/x#E', to: 'z/gone#C', fromHash: 'hx2', toHash: 'hz' }, V1, HEADS, V1),
    ).toBe(false);
  });

  it('is stale on a model’s side when that side’s hash or the procedure differs', () => {
    const j = { ...pair, fromHash: 'hx1', toHash: 'hy1', procedure: V1 };
    expect(staleFor('a/x', 'hx2', V1, j)).toBe('facts');
    // Stale only on the partner side: left to the partner's analysis.
    expect(staleFor('b/y', 'hy1', V1, j)).toBeNull();
    // The same facts under another procedure (M6 S7): told apart, the facts come first.
    expect(staleFor('b/y', 'hy1', V2, j)).toBe('procedure');
    expect(staleFor('b/y', 'hy1', V2, { ...j, procedure: null })).toBe('procedure');
    expect(staleFor('a/x', 'hx2', V2, j)).toBe('facts');
    expect(staleFor('b/y', 'hy1', V1, { ...j, toHash: null })).toBe('facts');
    // Untouched models never supersede it; intra-model pairs check both sides.
    expect(staleFor('c/z', 'hz', V2, j)).toBeNull();
    const intra = { from: 'a/x#E', to: 'a/x#C', fromHash: 'hx2', toHash: 'hx1', procedure: V1 };
    expect(staleFor('a/x', 'hx2', V1, intra)).toBe('facts');
    expect(staleFor('a/x', 'hx2', V2, { ...intra, toHash: 'hx2' })).toBe('procedure');
  });
});

describe('the human notes in the basis (M6 S5b)', () => {
  const relation = (id: string, extra: Partial<RelationRecord> = {}) =>
    ({
      id,
      type: 'message',
      fromRef: `a/x#${id}`,
      toRef: 'b/y#C',
      status: 'proposed',
      endpointState: 'ok',
      ...extra,
    }) as RelationRecord;
  const at = (id: string) => ({
    type: 'message' as const,
    from: `a/x#${id}` as Ref,
    to: 'b/y#C' as Ref,
  });
  const key = (id: string) => pairKey(at(id));
  /** One agent's proposals and withdrawals, a human's notes and decisions, by seq. */
  const history = (...entries: [kind: AssertionRecord['kind'], seq: number][]) =>
    entries.map(([kind, seq]) => {
      const human = kind === 'note' || kind === 'decision';
      return {
        kind,
        seq,
        verdict: kind === 'decision' ? 'hold' : null,
        sourceKind: human ? 'human' : 'agent',
        principalId: human ? YOU : ME,
        tier: null,
        confidence: null,
      } as unknown as AssertionRecord;
    });
  const histories = new Map([
    ['noted', history(['proposal', 1], ['note', 5], ['note', 3], ['decision', 9])],
    ['plain', history(['proposal', 2], ['decision', 8])],
    ['manual', history(['decision', 1], ['note', 7])],
    ['gone', history(['proposal', 1], ['note', 7], ['withdrawal', 8])],
    ['settled', history(['decision', 1], ['note', 7])],
    ['back', history(['proposal', 1], ['note', 3], ['withdrawal', 6], ['proposal', 9])],
  ]);
  const relations = [
    relation('noted', { status: 'held' }),
    relation('plain'),
    relation('manual', { type: 'manual' }),
    relation('gone', { status: 'obsolete' }),
    relation('settled', { status: 'accepted' }),
  ];
  const back = relation('back');

  it('are the last note per pair, not decisions, nor notes no agent sees', () => {
    expect(lastHumanNotes(relations, histories)).toEqual(
      new Map([
        [key('noted'), { seq: 5, hidden: [] }],
        [key('settled'), { seq: 7, hidden: [] }],
      ]),
    );
    // While the relation was obsolete, no claim listed it.
    expect(lastHumanNotes([back], histories)).toEqual(
      new Map([[key('back'), { seq: 3, hidden: [[6, 9]] }]]),
    );
  });

  it('were shown by a claim that is not older, unless the relation was obsolete then', () => {
    const note = { seq: 3, hidden: [[6, 9]] } as const;
    const seen = [2, 3, 5, 6, 8, 9, 20].filter((claimedSeq) => sawNotes(claimedSeq, note));
    expect(seen).toEqual([3, 5, 9, 20]);
    expect(sawNotes(4, undefined)).toBe(true);
    // A submitted task without a recorded claim: it matters only where a note exists.
    expect(sawNotes(null, undefined)).toBe(true);
    expect(sawNotes(null, { seq: 1, hidden: [] })).toBe(false);
  });

  it('are for one claim what it showed, whatever came later', () => {
    const shown = (claimedSeq: number | null) => [
      ...shownHumanNotes([...relations, back], histories, claimedSeq),
    ];
    expect(shown(null)).toEqual([]);
    expect(shown(4)).toEqual([
      [key('noted'), { seq: 3, hidden: [] }],
      [key('back'), { seq: 3, hidden: [] }],
    ]);
    // `gone` had its note and its proposal at 7; `back` was obsolete.
    expect(shown(7).map(([k]) => k)).toEqual([key('noted'), key('gone'), key('settled')]);
    expect(shown(9).map(([k]) => k)).toEqual([key('noted'), key('settled'), key('back')]);
  });

  it('leave a claim the pairs it still judges on everything known', () => {
    const notes = lastHumanNotes(relations, histories);
    const assignment = [at('noted'), at('plain')];
    const held = (list: typeof assignment | null, claimedSeq: number) =>
      heldAssignment({ assignment: list, claimedSeq, shownAnswers: null }, notes, NO_ANSWERS);
    expect(held(assignment, 5)).toEqual(assignment);
    expect(held(assignment, 4)).toEqual([at('plain')]);
    expect(held(null, 4)).toEqual([]);
  });

  it('name the relations noted since a claim that agents still judge', () => {
    expect([...notedSince(relations, histories, 4).keys()]).toEqual([key('noted')]);
    expect([...notedSince(relations, histories, 5).keys()]).toEqual([]);
    expect([...notedSince([back], histories, 7).keys()]).toEqual([key('back')]);
  });

  it('outdate a judgement without making its no-link stale on the facts', () => {
    const noLink = {
      id: 'nlk_1',
      type: 'message',
      fromRef: 'a/x#noted',
      toRef: 'b/y#C',
      origin: 'a/x',
      submissionId: 'sbm_1',
      fromHash: 'hx2',
      toHash: 'hy1',
      declared: { procedure: V1, llmModel: null },
      current: true,
    } as unknown as StoredNoLink;
    const notes = lastHumanNotes(relations, histories);
    const by = (claimedSeq: number) =>
      new Map([['sbm_1', { modelKey: 'a/x', claimedSeq, shownAnswers: null }]]);
    const outdated = noLinkJudgement(noLink, by(4), notes, NO_ANSWERS);
    expect(outdated).toMatchObject({ unseenNote: true, current: false });
    expect(noLinkJudgement(noLink, by(5), notes, NO_ANSWERS)).toMatchObject({
      unseenNote: false,
      current: true,
    });
    // Only such a judgement is queued for a note: one stale on the facts or under another
    // procedure has its own trigger.
    const missing = (j: Judgement, procedure = V1) =>
      missingHumanInput([j], HEADS, procedure, NO_ANSWERS);
    expect(missing(outdated)).toEqual([outdated]);
    expect(missing({ ...outdated, fromHash: 'hx1' })).toEqual([]);
    expect(missing(outdated, V2)).toEqual([]);
    expect(missing(noLinkJudgement(noLink, by(5), notes, NO_ANSWERS))).toEqual([]);
  });
});

describe('the answers to open questions in the basis (M6 S7)', () => {
  const noLink = {
    id: 'nlk_1',
    type: 'message',
    fromRef: 'a/x#E',
    toRef: 'b/y#C',
    origin: 'a/x',
    submissionId: 'sbm_1',
    fromHash: 'hx2',
    toHash: 'hy1',
    declared: { procedure: V1, llmModel: null },
    current: true,
  } as unknown as StoredNoLink;
  const typed = { type: 'message' as const, from: 'a/x#E' as Ref, to: 'b/y#C' as Ref };
  /** The no-link of a claim that showed these answers, on the answers there are now. */
  const judged = (shownAnswers: string[] | null, answers = answersAt()) =>
    noLinkJudgement(
      noLink,
      new Map([['sbm_1', { modelKey: 'a/x', claimedSeq: 20, shownAnswers }]]),
      new Map(),
      answers,
    );

  it('outdate a judgement whose claim did not show them, at either end', () => {
    for (const ref of [typed.from, typed.to]) {
      const answers = answersAt({ id: 'oqa_1', ref });
      const missed = judged(null, answers);
      expect(missed).toMatchObject({ unseenNote: false, unseenAnswer: true, current: false });
      expect(judged(['oqa_1'], answers)).toMatchObject({ unseenAnswer: false, current: true });
      // Its origin model judges again, unless the facts or the procedure have their own trigger.
      expect(missingHumanInput([missed], HEADS, V1, answers)).toEqual([missed]);
      expect(missingHumanInput([missed], HEADS, V2, answers)).toEqual([]);
      expect(currentPairs([missed], HEADS, V1, answers)).toEqual(new Set());
      expect(currentPairs([missed], HEADS, V1, NO_ANSWERS)).toEqual(new Set([pairKey(typed)]));
    }
    expect(judged(null, answersAt({ id: 'oqa_1', ref: 'a/x#Other' })).current).toBe(true);
  });

  it('outdate one again when a mark its claim showed is taken back, and only then', () => {
    const live = answersAt({ id: 'oqa_1', ref: typed.from, outside: {} });
    const gone = answersAt({ id: 'oqa_1', ref: typed.from, outside: { withdrawn: 30 } });
    expect(judged(['oqa_1'], live).current).toBe(true);
    expect(judged(['oqa_1'], gone).unseenAnswer).toBe(true);
    // Nobody judged on it: as if it had never been said.
    expect(judged(null, gone).current).toBe(true);
  });

  it('leave a claim the pairs it still judges on everything said', () => {
    const answers = answersAt({ id: 'oqa_1', ref: typed.from });
    const other = { ...typed, from: 'a/x#Other' as Ref };
    const held = (shownAnswers: string[] | null) =>
      heldAssignment(
        { assignment: [typed, other], claimedSeq: 1, shownAnswers },
        new Map(),
        answers,
      );
    expect(held(['oqa_1'])).toEqual([typed, other]);
    expect(held(null)).toEqual([other]);
  });

  it('leave a judgement listed where no claim would judge the pair again', () => {
    const answers = answersAt({ id: 'oqa_1', ref: typed.from });
    const missed = judged(null, answers);
    const plan = (basis: Candidate['basis'], settled: string[] = []) =>
      planClaim({
        modelKey: 'a/x',
        candidates: [{ ...typed, basis, score: 0.5, signals: {} }],
        relations: [],
        judgements: [missed],
        settled: new Set(settled),
        partners: new Map(),
        partnerCandidates: () => new Set(basis === 'compatible' ? [] : [pairKey(typed)]),
      });
    expect(plan('key')).toEqual({ judged: [], skip: [], assignment: [typed] });
    expect(plan('compatible')).toEqual({ judged: [missed], skip: [], assignment: [] });
    expect(plan('key', [pairKey(typed)])).toEqual({ judged: [missed], skip: [], assignment: [] });
    // One a note outdated, too, is not: the note is on a relation, which a claim lists.
    const noted = { ...missed, unseenNote: true, unseenAnswer: false };
    expect(
      planClaim({
        modelKey: 'a/x',
        candidates: [],
        relations: [],
        judgements: [noted],
        settled: new Set(),
        partners: new Map(),
        partnerCandidates: () => new Set(),
      }).judged,
    ).toEqual([]);
  });

  it('leave no proposal beside a no-link that holds without them: outdated or its agent’s own', () => {
    const relation = {
      id: 'rel_1',
      type: 'message',
      fromRef: typed.from,
      toRef: typed.to,
      status: 'proposed',
      endpointState: 'ok',
    } as unknown as RelationRecord;
    const denied = (
      src: { by?: PrincipalId; from?: string; procedure?: DeclaredProcedure; seq?: number },
      answers = NO_ANSWERS,
    ) => {
      const proposal = {
        id: 'ast_1',
        kind: 'proposal',
        seq: src.seq ?? 1,
        verdict: null,
        sourceKind: 'agent',
        principalId: src.by ?? ME,
        submissionId: 'sbm_0',
        fromHash: 'hx2',
        toHash: 'hy1',
        declared: { procedure: src.procedure ?? V1, llmModel: null },
      } as unknown as AssertionRecord;
      const view = { claimedSeq: 1, shownAnswers: null };
      return overruledProposals(
        [relation],
        [{ ...noLink, principalId: ME, seq: 5 }],
        new Map([['rel_1', [proposal]]]),
        new Map([
          ['sbm_0', { modelKey: src.from ?? 'a/x', ...view }],
          ['sbm_1', { modelKey: 'a/x', ...view }],
        ]),
        HEADS,
        V1,
        answers,
      ).map(({ stance }) => stance.id);
    };
    expect(denied({})).toEqual(['ast_1']);
    expect(denied({ by: YOU, procedure: V2 })).toEqual(['ast_1']);
    // A current one of another agent, or from the partner's analysis, is a disagreement.
    expect(denied({ by: YOU })).toEqual([]);
    expect(denied({ from: 'b/y' })).toEqual([]);
    // So is one made after the no-link, whatever it is outdated by.
    expect(denied({ by: YOU, procedure: V2, seq: 9 })).toEqual([]);
    // The no-link missed an answer: the pair is judged again first.
    expect(denied({}, answersAt({ id: 'oqa_1', ref: typed.from }))).toEqual([]);
  });
});

describe('planClaim: who judges a candidate pair', () => {
  const candidate = (
    from: string,
    to: string,
    type: Candidate['type'] = 'message',
    basis: Candidate['basis'] = 'lexical',
  ): Candidate => ({
    type,
    from: from as Ref,
    to: to as Ref,
    basis,
    score: 0.5,
    signals: {},
  });
  const judgement = (j: Partial<Judgement>): Judgement => ({
    kind: 'no-link',
    id: 'nlk_1',
    relationId: null,
    type: 'message',
    from: 'b/y#E',
    to: 'c/z#C',
    origin: 'b/y',
    principalId: YOU,
    handle: 'agent:you',
    reason: 'no-evidence: nein',
    fromHash: 'h',
    toHash: 'h',
    procedure: V1,
    view: undefined,
    unseenNote: false,
    unseenAnswer: false,
    current: true,
    ...j,
  });
  const queued: PartnerTask = {
    state: 'queued',
    live: false,
    assignment: new Set(),
    sawClaimant: false,
  };
  const claimed = (keys: string[], extra: Partial<PartnerTask> = {}): PartnerTask => ({
    state: 'claimed',
    live: true,
    assignment: new Set(keys),
    sawClaimant: true,
    ...extra,
  });
  const P = candidate('b/y#E', 'c/z#C');
  const Q = candidate('b/y#E', 'a/x#C');
  const plan = (
    partners: [string, PartnerTask][],
    extra: { judgements?: Judgement[]; settled?: string[]; inPartner?: boolean } = {},
  ) =>
    planClaim({
      modelKey: 'b/y',
      candidates: [P, Q, P],
      relations: [],
      judgements: extra.judgements ?? [],
      settled: new Set(extra.settled ?? []),
      partners: new Map(partners),
      partnerCandidates: () => new Set(extra.inPartner === false ? [] : [pairKey(P), pairKey(Q)]),
    });

  it('assigns every pair without judgement, decision or partner task to the claim, once', () => {
    expect(plan([])).toEqual({ judged: [], skip: [], assignment: [P, Q].map(typed) });
  });

  it('assigns rule, key and lexical pairs only; compatible ones are the search space', () => {
    const K = candidate('b/y#E', 'c/z#K', 'message', 'key');
    const U = candidate('a/x#Call', 'b/y#Process', 'call', 'rule');
    const C = candidate('b/y#E', 'c/z#C2', 'message', 'compatible');
    const D = candidate('b/y#E', 'a/x#C2', 'message', 'compatible');
    const run = (partners: [string, PartnerTask][], judgements: Judgement[] = []) =>
      planClaim({
        modelKey: 'b/y',
        candidates: [K, U, C, P, D],
        relations: [],
        judgements,
        settled: new Set(),
        partners: new Map(partners),
        partnerCandidates: () => new Set([K, U, C, P, D].map(pairKey)),
      });
    // Neither assigned nor skipped nor uncovered: `candidates` keeps C and D.
    expect(run([])).toEqual({ judged: [], skip: [], assignment: [K, U, P].map(typed) });
    // A queued partner that sorts first never takes a compatible pair from here.
    expect(run([['a/x', queued]]).skip).toEqual([{ ...typed(U), model: 'a/x', reason: 'queued' }]);
    // A live claimed partner whose assignment holds the pair (its basis there is
    // systematic) is judging it now: skipped, so it is not examined twice.
    expect(run([['c/z', claimed([pairKey(C)])]])).toEqual({
      judged: [],
      skip: [{ ...typed(C), model: 'c/z', reason: 'claimed' }],
      assignment: [K, U, P].map(typed),
    });
    // A judged compatible pair is listed in `judged`, like any other.
    const verdict = judgement({ from: C.from, to: C.to });
    expect(run([], [verdict])).toEqual({
      judged: [verdict],
      skip: [],
      assignment: [K, U, P].map(typed),
    });
  });

  it('skips a pair a live claimed partner holds, if its claim saw this model as it is', () => {
    expect(plan([['c/z', claimed([pairKey(P)])]]).skip).toEqual([
      { ...typed(P), model: 'c/z', reason: 'claimed' },
    ]);
    for (const other of [
      claimed([pairKey(P)], { live: false }),
      claimed([pairKey(P)], { sawClaimant: false }),
      claimed([]),
    ]) {
      expect(plan([['c/z', other]]).assignment).toEqual([P, Q].map(typed));
    }
  });

  it('skips a pair of a queued partner whose key sorts first and that has it as a candidate', () => {
    // a/x sorts before b/y: Q goes to a/x; c/z sorts after: P stays here.
    const out = plan([
      ['a/x', queued],
      ['c/z', queued],
    ]);
    expect(out.skip).toEqual([{ ...typed(Q), model: 'a/x', reason: 'queued' }]);
    expect(out.assignment).toEqual([typed(P)]);
    expect(plan([['a/x', queued]], { inPartner: false }).assignment).toEqual([P, Q].map(typed));
  });

  it('lists current judgements and assigns no judged or settled pair; stale ones count as none', () => {
    const current = judgement({});
    const stale = judgement({ id: 'nlk_2', from: Q.from, to: Q.to, current: false });
    const out = plan([], { judgements: [stale, current] });
    expect(out.judged).toEqual([current]);
    expect(out.assignment).toEqual([typed(Q)]);
    expect(plan([], { settled: [pairKey(Q)] }).assignment).toEqual([typed(P)]);
  });

  it('keeps intra-model pairs for the claim', () => {
    const intra = candidate('b/y#E', 'b/y#C2');
    const out = planClaim({
      modelKey: 'b/y',
      candidates: [intra],
      relations: [],
      judgements: [],
      settled: new Set(),
      partners: new Map([['b/y', claimed([pairKey(intra)])]]),
      partnerCandidates: () => new Set([pairKey(intra)]),
    });
    expect(out.assignment).toEqual([typed(intra)]);
  });

  it('assigns relations in neither list like systematic candidates, whatever their basis', () => {
    // C: a relation on a compatible pair; R: a relation that is no candidate (beyond the caps).
    const C = candidate('b/y#E', 'c/z#C2', 'message', 'compatible');
    const D = candidate('b/y#E', 'a/x#C2', 'message', 'compatible');
    const R = { type: 'message' as const, from: 'a/x#R' as Ref, to: 'b/y#R' as Ref };
    const run = (
      partners: [string, PartnerTask][],
      extra: { judgements?: Judgement[]; settled?: string[] } = {},
    ) =>
      planClaim({
        modelKey: 'b/y',
        candidates: [C, D, P],
        relations: [R, typed(C)],
        judgements: extra.judgements ?? [],
        settled: new Set(extra.settled ?? []),
        partners: new Map(partners),
        partnerCandidates: () => new Set([P, C].map(pairKey).concat(pairKey(R))),
      });
    // Candidates first (C counts as assigned, D stays the search space), then the other relations.
    expect(run([])).toEqual({ judged: [], skip: [], assignment: [typed(C), typed(P), R] });
    // Rule 1: a live claimed partner holds the relation pair.
    expect(run([['a/x', claimed([pairKey(R)])]])).toEqual({
      judged: [],
      skip: [{ ...R, model: 'a/x', reason: 'claimed' }],
      assignment: [typed(C), typed(P)],
    });
    // Rule 2: a queued partner that sorts first judges it at its own claim.
    expect(run([['a/x', queued]]).skip).toEqual([{ ...R, model: 'a/x', reason: 'queued' }]);
    // A current judgement or a settling decision: nobody's pair.
    const verdict = judgement({ from: R.from, to: R.to });
    expect(run([], { judgements: [verdict] }).assignment).toEqual([typed(C), typed(P)]);
    expect(run([], { settled: [pairKey(C)] }).assignment).toEqual([typed(P), R]);
  });

  describe('a pair of the search space whose no-link lost its ground', () => {
    const C = candidate('b/y#E', 'c/z#C2', 'message', 'compatible');
    const view = (shown: string[] = []) => ({ claimedSeq: 1, shownAnswers: shown });
    const LACKS = 'missing-info: Wer den Zoll beauftragt, fehlt.';
    const lacks = (j: Partial<Judgement> = {}): Judgement =>
      judgement({
        from: C.from,
        to: C.to,
        origin: 'b/y',
        reason: LACKS,
        view: view(),
        current: false,
        unseenAnswer: true,
        ...j,
      });
    const said = answersAt({ id: 'oqa_1', ref: C.to });
    const takenBack = answersAt({ id: 'oqa_1', ref: C.to, outside: { withdrawn: 20 } });
    const reopened = (
      judgements: Judgement[],
      extra: { answers?: typeof said; named?: Record<string, Candidate[]> } = {},
    ) =>
      reopenedPairs({
        judgements,
        named: (key) => (extra.named?.[key] ?? []).map(typed),
        heads: new Map([
          ['b/y', 'h'],
          ['c/z', 'h'],
        ]),
        procedure: V1,
        answers: extra.answers ?? said,
      });
    const AGAIN = [{ pair: typed(C), origin: 'b/y', reason: LACKS }];

    it('is asked again where a fact was missing and somebody answered', () => {
      expect(reopened([lacks()])).toEqual(AGAIN);
      expect(reopened([lacks()], { answers: NO_ANSWERS })).toEqual([]);
      expect(reopened([lacks({ view: view(['oqa_1']) })])).toEqual([]);
      expect(reopened([lacks({ reason: 'no-evidence: Nein.' })])).toEqual([]);
      // Stale on its facts, or a relation's note: another trigger.
      expect(reopened([lacks({ fromHash: 'h0' })])).toEqual([]);
      expect(reopened([lacks({ unseenNote: true })])).toEqual([]);
      expect(reopened([lacks({ kind: 'link', reason: null })])).toEqual([]);
    });

    it('is asked again where the outside mark it was judged with is withdrawn', () => {
      const outside = { reason: 'other-context: Der Partner liegt außerhalb.' };
      const marked = lacks({ ...outside, view: view(['oqa_1']) });
      expect(reopened([marked], { answers: takenBack })).toEqual([{ ...AGAIN[0], ...outside }]);
      // Nobody judged with it: nothing to take back, also not where a fact is missing.
      expect(reopened([lacks(outside), lacks()], { answers: takenBack })).toEqual([]);
    });

    it('is none a claim names, and at most what the claim has room for', () => {
      expect(reopened([lacks()], { named: { 'b/y': [C] } })).toEqual([]);
      expect(reopened([lacks()], { named: { 'c/z': [C] } })).toEqual([]);
      const many = (n: number) =>
        Array.from({ length: n }, (_, i) => candidate(`b/y#N${i}`, 'c/z#C'));
      expect(reopened([lacks()], { named: { 'b/y': many(CLAIM_PAIRS - 1) } })).toEqual(AGAIN);
      expect(reopened([lacks()], { named: { 'b/y': many(CLAIM_PAIRS) } })).toEqual([]);
      // One pair, however many agents of the model ruled it out.
      expect(reopened([lacks(), lacks({ id: 'nlk_2', principalId: ME })])).toEqual(AGAIN);
    });

    it('is assigned to its agent’s model alone, whatever the keys', () => {
      const run = (
        modelKey: string,
        partners: [string, PartnerTask][],
        extra: { judgements?: Judgement[]; settled?: string[]; origins?: string[] } = {},
      ) =>
        planClaim({
          modelKey,
          candidates: [C],
          relations: [],
          judgements: extra.judgements ?? [lacks()],
          settled: new Set(extra.settled ?? []),
          partners: new Map(partners),
          partnerCandidates: () => new Set(),
          reopened: (extra.origins ?? ['b/y']).map((origin) => ({
            pair: typed(C),
            origin,
            reason: LACKS,
          })),
        });
      const mine = { judged: [], skip: [], assignment: [typed(C)] };
      const nothing = { judged: [], skip: [], assignment: [] };
      const left = (model: string, reason: 'queued' | 'claimed') => ({
        ...nothing,
        skip: [{ ...typed(C), model, reason }],
      });
      expect(run('b/y', [])).toEqual(mine);
      expect(run('b/y', [['c/z', queued]])).toEqual(mine);
      expect(run('b/y', [['c/z', claimed([pairKey(C)])]])).toEqual(left('c/z', 'claimed'));
      // The other model's claim leaves it to that one, and never judges it itself.
      expect(run('c/z', [['b/y', queued]])).toEqual(left('b/y', 'queued'));
      expect(run('c/z', [['b/y', claimed([pairKey(C)])]])).toEqual(left('b/y', 'claimed'));
      expect(run('c/z', [])).toEqual(nothing);
      const theirs = { origins: ['c/z'] };
      expect(run('b/y', [['c/z', queued]], theirs)).toEqual(left('c/z', 'queued'));
      expect(run('c/z', [['b/y', queued]], theirs)).toEqual(mine);
      // Ruled out from both sides: like any pair both name, the first key judges it.
      const both = { origins: ['b/y', 'c/z'] };
      expect(run('b/y', [['c/z', queued]], both)).toEqual(mine);
      expect(run('c/z', [['b/y', queued]], both)).toEqual(left('b/y', 'queued'));
      // Another agent's current judgement holds, and so does a decision.
      const other = judgement({ from: C.from, to: C.to });
      expect(run('b/y', [], { judgements: [lacks(), other] })).toEqual({
        ...nothing,
        judged: [other],
      });
      expect(run('b/y', [], { settled: [pairKey(C)] }).assignment).toEqual([]);
    });
  });

  it('assigns a relation unless it is manual, obsolete, settled or has a missing end', () => {
    const relation = (extra: Partial<RelationRecord>) =>
      ({
        type: 'message',
        status: 'proposed',
        endpointState: 'ok',
        ...extra,
      }) as RelationRecord;
    for (const r of [
      relation({}),
      relation({ status: 'held' }),
      relation({ status: 'rejected', endpointState: 'changed' }),
      relation({ status: 'proposed', endpointState: 'changed' }),
    ]) {
      expect(isAssignedRelation(r), JSON.stringify(r)).toBe(true);
    }
    for (const r of [
      relation({ type: 'manual' }),
      relation({ status: 'obsolete' }),
      relation({ status: 'accepted' }),
      relation({ status: 'rejected' }),
      relation({ endpointState: 'missing' }),
    ]) {
      expect(isAssignedRelation(r), JSON.stringify(r)).toBe(false);
    }
  });

  it('settles the pairs of decided relations, and every typed pair a person linked by hand', () => {
    const relation = (type: string, from: string, to: string, extra: Partial<RelationRecord>) =>
      ({
        type,
        fromRef: from,
        toRef: to,
        status: 'accepted',
        endpointState: 'ok',
        ...extra,
      }) as RelationRecord;
    const typedKeys = (from: string, to: string) =>
      (['call', 'message', 'signal', 'trigger'] as const).flatMap((type) => [
        pairKey({ type, from, to }),
        pairKey({ type, from: to, to: from }),
      ]);
    const settled = settledPairs([
      relation('message', 'a/x#A', 'b/y#A', {}),
      relation('message', 'a/x#B', 'b/y#B', { status: 'rejected' }),
      relation('message', 'a/x#C', 'b/y#C', { status: 'rejected', endpointState: 'changed' }),
      relation('message', 'a/x#D', 'b/y#D', { status: 'proposed' }),
      relation('manual', 'a/x#E', 'b/y#E', { endpointState: 'changed' }),
      relation('manual', 'a/x#F', 'b/y#F', { status: 'rejected' }),
      relation('manual', 'a/x#G', 'b/y#G', { status: 'held' }),
    ]);
    expect([...settled].sort()).toEqual(
      [
        pairKey({ type: 'message', from: 'a/x#A', to: 'b/y#A' }),
        pairKey({ type: 'message', from: 'a/x#B', to: 'b/y#B' }),
        ...typedKeys('a/x#E', 'b/y#E'),
      ].sort(),
    );
  });

  function typed(c: Candidate) {
    return { type: c.type, from: c.from, to: c.to };
  }
});

describe('validateNoLink', () => {
  /** An assessor for a/x#E → b/y#C: message and (for a/x#M → b/y#M) message and signal. */
  const assess = ({ type, from, to }: PairQuery): PairAssessment => {
    const known = ['a/x#E', 'a/x#M', 'a/x#S', 'b/y#C', 'b/y#M', 'b/y#T'];
    if (!known.includes(from) || !known.includes(to)) return { ok: false, reason: 'unknown-ref' };
    if (from === 'a/x#E' && to === 'b/y#C' && type === 'message') {
      return { ok: true, tier: 'lexical', score: 0.5, signals: {}, hinted: false };
    }
    if (from === 'a/x#M' && to === 'b/y#M' && (type === 'message' || type === 'signal')) {
      return { ok: true, tier: 'key', score: 1, signals: {}, hinted: false };
    }
    if (from === 'a/x#S' && to === 'b/y#T' && type === 'trigger') {
      return { ok: false, reason: 'same-process' };
    }
    return { ok: false, reason: 'type-mismatch' };
  };
  const check = (item: { type?: string; from: string; to: string; reason?: string }) => {
    const v = validateNoLink({ reason: 'x', ...item }, assess, 'a/x');
    return v.ok ? v.value.type : v.reason;
  };

  it('checks in order and takes the one type the endpoints fit', () => {
    expect(check({ type: 'manual', from: 'nope', to: 'b/y#C' })).toBe('type-not-allowed');
    expect(check({ from: 'nope', to: 'b/y#C', reason: '\u0000' })).toBe('malformed-ref');
    expect(check({ from: 'c/z#E', to: 'b/y#C', reason: '\u0000' })).toBe('control-characters');
    expect(check({ from: 'c/z#E', to: 'b/y#C' })).toBe('outside-task-model');
    expect(check({ from: 'a/x#Nope', to: 'b/y#C' })).toBe('unknown-ref');
    expect(check({ type: 'signal', from: 'a/x#E', to: 'b/y#C' })).toBe('type-mismatch');
    expect(check({ type: 'message', from: 'a/x#E', to: 'b/y#C' })).toBe('message');
    expect(check({ from: 'a/x#E', to: 'b/y#C' })).toBe('message');
    expect(check({ from: 'a/x#M', to: 'b/y#M' })).toBe('type-required');
    expect(check({ type: 'signal', from: 'a/x#M', to: 'b/y#M' })).toBe('signal');
    // No type fits: a type whose endpoint roles fit names the reason.
    expect(check({ from: 'a/x#S', to: 'b/y#T' })).toBe('same-process');
    expect(check({ from: 'a/x#E', to: 'b/y#T' })).toBe('type-mismatch');
  });

  it('knows every reason it answers', () => {
    expect(NO_LINK_INVALID_REASONS).toContain('also-proposed');
    expect(NO_LINK_INVALID_REASONS.indexOf('type-not-allowed')).toBe(0);
  });
});

describe('judged and skip in the claim input', () => {
  const projectFacts: ProjectFacts = { models: [] };
  const base = {
    model: {
      key: 'b/y',
      name: null,
      revisionId: 'rev_01J9Z3N4X5Q6R7S8T9V0W1X2Y3' as const,
      rev: 1,
      engine: null,
      derivedKind: null,
      processes: [],
    },
    projectFacts,
    candidates: [],
    relations: [],
    histories: new Map(),
    findings: [],
  };
  const j = (x: Partial<Judgement>): Judgement => ({
    kind: 'no-link',
    id: 'nlk_1',
    relationId: null,
    type: 'message',
    from: 'b/y#E',
    to: 'c/z#C',
    origin: 'c/z',
    principalId: YOU,
    handle: 'agent:you',
    reason: null,
    fromHash: null,
    toHash: null,
    procedure: V1,
    view: undefined,
    unseenNote: false,
    unseenAnswer: false,
    current: true,
    ...x,
  });

  it('renders link verdicts by relation, no-links with their pair and a cut reason, sorted', () => {
    const input = renderClaimInput({
      ...base,
      claimant: ME,
      judged: [
        j({ id: 'nlk_2', from: 'b/y#F', reason: `no-evidence: ${'x'.repeat(200)}` }),
        j({
          kind: 'link',
          id: 'asr_1',
          relationId: 'rel_01J9Z3N4X5Q6R7S8T9V0W1X2Y3',
          origin: 'b/y',
          principalId: ME,
          handle: 'agent:me',
        }),
      ],
      skip: [{ type: 'trigger', from: 'b/y#End', to: 'c/z#Start', model: 'c/z', reason: 'queued' }],
    });
    const reason = input.judged?.[1] && 'reason' in input.judged[1] ? input.judged[1].reason : '';
    expect(reason).toHaveLength(120);
    expect(reason.endsWith('…')).toBe(true);
    expect(input.judged).toEqual([
      { relation: 'rel_01J9Z3N4X5Q6R7S8T9V0W1X2Y3', origin: 'b/y', by: 'agent:me', mine: true },
      { type: 'message', from: 'b/y#F', to: 'c/z#C', origin: 'c/z', by: 'agent:you', reason },
    ]);
    expect(input.skip).toEqual([
      { type: 'trigger', from: 'b/y#End', to: 'c/z#Start', model: 'c/z', reason: 'queued' },
    ]);
    expect(ClaimInput.parse(input)).toEqual(input);
    // Both lists sit between relations and findings and are left out when empty.
    expect(Object.keys(input)).toEqual([
      'format',
      'model',
      'facts',
      'candidates',
      'partners',
      'relations',
      'judged',
      'skip',
    ]);
    const bare = renderClaimInput(base);
    expect(bare).not.toHaveProperty('judged');
    expect(bare).not.toHaveProperty('skip');
  });

  const input = renderClaimInput({
    ...base,
    findings: [{ kind: 'dangling-throw', refs: ['b/y#E'], detail: 'x' }],
    bounds: { pairsOmitted: 1 },
  });

  it('renders the answers to open questions before the findings, nothing without one', () => {
    const { counting } = answersAt(
      { id: 'oqa_2', ref: 'b/y#C', seq: 9, outside: {} },
      { id: 'oqa_1', ref: 'b/y#E', seq: 7, text: 'Das macht DHL.', question: 'Wer holt ab?' },
    );
    const answered = withAnswers(input, counting);
    expect(answered.answers).toEqual([
      {
        subject: 'b/y#E',
        question: 'Wer holt ab?',
        text: 'Das macht DHL.',
        at: '2026-11-01T10:00:00.000Z',
      },
      {
        subject: 'b/y#C',
        question: 'Wer nimmt die Nachricht an?',
        outside: true,
        at: '2026-11-01T10:00:00.000Z',
      },
    ]);
    expect(Object.keys(answered).slice(-3)).toEqual(['answers', 'findings', 'bounds']);
    expect(ClaimInput.parse(answered)).toEqual(answered);
    expect(withAnswers(input, [])).toBe(input);
  });

  it('cuts the longest answers first and to one length, and leaves none out', () => {
    const many = (n: number, chars: number) =>
      answersAt(
        ...Array.from({ length: n }, (_, i) => ({
          id: `oqa_${i}`,
          ref: `b/y#E${i}`,
          text: i % 2 === 0 ? 'ä'.repeat(chars) : 'Kurz und knapp.',
        })),
      ).counting;
    const bytes = (list: unknown) => Buffer.byteLength(JSON.stringify(list), 'utf8');
    const lengths = (list: ReturnType<typeof claimAnswers>) =>
      new Set(list.map((a) => a.text?.length));
    // Whole while they fit, whatever the rest of the claim takes.
    expect(claimAnswers(many(10, 2000))[0]?.text).toHaveLength(2000);
    const cut = claimAnswers(many(40, 2000));
    expect(cut).toHaveLength(40);
    expect(bytes(cut)).toBeLessThanOrEqual(CLAIM_ANSWER_BYTES);
    expect(bytes(cut)).toBeGreaterThan(CLAIM_ANSWER_BYTES - 100);
    expect(cut[0]?.text?.endsWith('ä…')).toBe(true);
    expect(cut[1]?.text).toBe('Kurz und knapp.');
    expect(lengths(cut).size).toBe(2);
    // Too many for the budget: all of them, at the shortest.
    const all = claimAnswers(many(400, 2000));
    expect(all).toHaveLength(400);
    expect(lengths(all)).toEqual(new Set([CLAIM_ANSWER_MIN_CHARS, 'Kurz und knapp.'.length]));
    expect(claimInputBytes(withAnswers(input, many(400, 2000)))).toBeGreaterThan(
      CLAIM_ANSWER_BYTES,
    );
  });

  it('knows which answers it shows uncut: all, unless the claim or a placement’s limit cuts them', () => {
    const { counting } = answersAt(
      ...Array.from({ length: 40 }, (_, i) => ({
        id: `oqa_${i}`,
        ref: `b/y#E${i}`,
        text: i % 2 === 0 ? 'ä'.repeat(CLAIM_PLACEMENT_NOTE_CHARS + 1) : 'x'.repeat(300),
      })),
      { id: 'oqa_mark', ref: 'b/y#Mark', outside: {} },
    );
    const ids = counting.map((a) => a.id);
    const whole = (...limits: number[]) =>
      wholeAnswers(counting, claimAnswers(counting, ...limits));
    expect(whole()).toEqual(ids);
    // One character more than a placement claim shows.
    const short = ids.filter((id) => id === 'oqa_mark' || Number(id.slice(4)) % 2 === 1);
    expect(whole(CLAIM_ANSWER_BYTES, CLAIM_PLACEMENT_NOTE_CHARS)).toEqual(short);
    // A budget too small for all cuts them to one length, the shorter ones too.
    expect(whole(16 * 1024)).toEqual(['oqa_mark']);
    expect(wholeAnswers([])).toEqual([]);
  });
});
