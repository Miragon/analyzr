// The pairs a claim names (owner decision 36, „Kappen, Rest als Befund“), on a
// generated fan-out with the real candidate pass: 1,000 throws with five
// lexical partners each, 5,000 pairs around the sender, more than 400 KB of
// a claim input. Its claim names at most 500 of them and as many as fit,
// shared out per throw round by round, the best of each first; the estimate
// of eval:descriptive names the same.
import {
  CLAIM_PAIR_BYTES,
  CLAIM_PAIRS,
  MAX_FINDING_REFS,
  type Candidate,
  type ProjectFacts,
} from '@analyzr/contracts';
import { estimateClaimInput } from '@analyzr/eval-tools';
import { runRules } from '@analyzr/relations';
import { describe, expect, it } from 'vitest';

import { libraryAnalysis } from '../../src/analysis.ts';
import { claimPairCost, claimLandscape, renderClaimInput } from '../../src/domain/claim-input.ts';
import { claimPairs } from '../../src/domain/claim-pairs.ts';
import { pairKey } from '../../src/domain/judgements.ts';
import type { CandidatePassOutcome } from '../../src/domain/ports.ts';
import { bandFanOut, RECEIVER, SENDER } from '../support/fan-out.ts';
import { extractFake, fakeBpmn } from '../support/fake-analysis.ts';

const N = 1000;

function factsOf(specs: Record<string, Parameters<typeof fakeBpmn>[0]>): ProjectFacts {
  return {
    models: Object.entries(specs).map(([modelKey, spec]) => {
      const { factsVersion, processes, facts, messageFlows } = extractFake(
        fakeBpmn(spec),
        modelKey,
      );
      return { modelKey, factsVersion, processes, facts, messageFlows };
    }),
  };
}

const facts = factsOf(bandFanOut(N));
const passOf = (f: ProjectFacts): Promise<CandidatePassOutcome> =>
  libraryAnalysis.candidatePass({ version: null, facts: f });

/** The bytes of `candidates` and the partners and processes they name in a claim input. */
function pairBytes(input: ReturnType<typeof renderClaimInput>): number {
  const json = (v: unknown) => Buffer.byteLength(JSON.stringify(v), 'utf8');
  const entries = (o: Record<string, unknown> | undefined) =>
    Object.entries(o ?? {}).reduce((sum, [k, v]) => sum + json(k) + 1 + json(v) + 1, 0);
  return (
    input.candidates.reduce((sum, c) => sum + json(c) + 1, 0) +
    entries(input.partners) +
    entries(input.partnerProcesses)
  );
}

const ownEndpoint = (c: Candidate) => (c.from.startsWith(`${SENDER}#`) ? c.from : c.to);

/** Fair: every throw keeps a prefix of its own pairs, and the counts differ by one at most. */
function expectFair(own: readonly Candidate[], within: readonly Candidate[]) {
  const byThrow = new Map<string, Candidate[]>();
  for (const c of own) byThrow.set(ownEndpoint(c), [...(byThrow.get(ownEndpoint(c)) ?? []), c]);
  const kept = new Set(within);
  const counts: number[] = [];
  for (const list of byThrow.values()) {
    const n = list.filter((c) => kept.has(c)).length;
    expect(list.slice(0, n).every((c) => kept.has(c))).toBe(true);
    counts.push(n);
  }
  expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
  return byThrow;
}

describe('the pairs a claim names', () => {
  it('are as many as fit in the byte bound, shared out per endpoint, the best of each first', async () => {
    const pass = await passOf(facts);
    if (!pass.ok) throw new Error('no pass');
    const own = pass.pass.own(SENDER);
    // The fan-out: five lexical partners per throw.
    expect(own).toHaveLength(5 * N);
    expect(new Set(own.map((c) => c.basis))).toEqual(new Set(['lexical']));

    // The byte bound alone: the count bound would end the quota at 500.
    const pairs = claimPairs(facts, pass, {
      pairs: Number.POSITIVE_INFINITY,
      bytes: CLAIM_PAIR_BYTES,
    });
    const within = pairs.within(SENDER);
    const beyond = pairs.beyond(SENDER);
    expect(within.length).toBeGreaterThan(2 * N);
    expect(within.length + beyond.size).toBe(own.length);
    // In the candidates' order, none beyond among them.
    expect(within).toEqual(own.filter((c) => !beyond.has(pairKey(c))));

    const byThrow = expectFair(own, within);
    const kept = new Set(within);

    // Within the bound as the claim input renders them, and tight: one more pair would not fit.
    const input = renderClaimInput({
      model: {
        key: SENDER,
        name: null,
        revisionId: `rev_${'0'.repeat(26)}`,
        rev: 1,
        engine: null,
        processes: [],
      },
      projectFacts: facts,
      candidates: within,
      relations: [],
      histories: new Map(),
      findings: [],
    });
    const bytes = pairBytes(input);
    expect(bytes).toBeLessThanOrEqual(CLAIM_PAIR_BYTES);
    const cost = claimPairCost(claimLandscape(facts), SENDER);
    const largest = Math.max(...own.map((c) => cost(c, new Set()).bytes));
    expect(bytes).toBeGreaterThan(CLAIM_PAIR_BYTES - largest);

    // One finding for the rest: the throws with pairs left out, and the counts.
    const finding = pairs.finding(SENDER);
    const left = [...byThrow].filter(([, list]) => list.some((c) => !kept.has(c)));
    expect(finding?.kind).toBe('claim-bound');
    expect(finding?.refs).toEqual(left.map(([ref]) => ref).sort());
    expect(finding?.detail).toContain(
      `nennt dem Agenten ${within.length.toLocaleString('de-DE')} von 5.000 möglichen Paaren`,
    );
    // The receiver's claim is bounded the same way; a pass without candidates bounds nothing.
    expect(pairs.findings([SENDER, RECEIVER]).map((f) => f.refs[0]?.split('#')[0])).toEqual([
      SENDER,
      RECEIVER,
    ]);
    const none = claimPairs(facts, { ok: false, reason: 'too-complex' });
    expect(none.within(SENDER)).toEqual([]);
    expect(none.findings([SENDER, RECEIVER])).toEqual([]);
  }, 120_000);

  it('are at most as many as one submission answers (owner, „Zusätzlich ~500 Paare“)', async () => {
    const pass = await passOf(facts);
    if (!pass.ok) throw new Error('no pass');
    const own = pass.pass.own(SENDER);
    const pairs = claimPairs(facts, pass);
    const within = pairs.within(SENDER);
    // 500 of the 5,000, the throws' first pairs in rank order (the 1,000 throws' first round
    // is cut), each throw's best first; the bytes would allow more than 2,000.
    expect(within).toHaveLength(CLAIM_PAIRS);
    expect(pairs.beyond(SENDER).size).toBe(5 * N - CLAIM_PAIRS);
    expectFair(own, within);
    const firsts = [...expectFair(own, own).values()].map((list) => list[0] as Candidate);
    const rank = new Map(own.map((c, i) => [c, i]));
    const best = firsts
      .sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0))
      .slice(0, CLAIM_PAIRS);
    expect(new Set(within)).toEqual(new Set(best));
    const finding = pairs.finding(SENDER);
    expect(finding?.detail).toContain(
      'nennt dem Agenten 500 von 5.000 möglichen Paaren, höchstens 500 und so viele, wie in 400.000 Bytes passen',
    );

    // eval:descriptive's estimate names the same pairs and says so the same way.
    const input = renderClaimInput({
      model: {
        key: SENDER,
        name: null,
        revisionId: `rev_${'0'.repeat(26)}`,
        rev: 1,
        engine: null,
        processes: [],
      },
      projectFacts: facts,
      candidates: within,
      relations: [],
      histories: new Map(),
      findings: [],
    });
    const estimate = estimateClaimInput({
      projectFacts: facts,
      rules: runRules(facts),
      modelKey: SENDER,
      engine: null,
    });
    expect(estimate.candidates.filter((c) => c[3] !== 'compatible')).toEqual(input.candidates);
    expect(estimate.bounds).toEqual({ pairsOmitted: 5 * N - CLAIM_PAIRS });
    // Both list at most MAX_FINDING_REFS of its refs and count them all (blind review 12).
    if (!finding) throw new Error('no claim-bound');
    expect(estimate.findings?.filter((f) => f.kind === 'claim-bound')).toEqual([
      { ...finding, refs: finding.refs.slice(0, MAX_FINDING_REFS), refCount: N },
    ]);
  }, 120_000);

  it('keeps every pair of a landscape within the bound', async () => {
    const small = factsOf(bandFanOut(20));
    const pass = await passOf(small);
    if (!pass.ok) throw new Error('no pass');
    const pairs = claimPairs(small, pass);
    expect(pairs.within(SENDER)).toEqual(pass.pass.own(SENDER));
    expect(pairs.beyond(SENDER).size).toBe(0);
    expect(pairs.findings([SENDER, RECEIVER])).toEqual([]);
  });
});
