// The bounds on candidate scoring (owner decision 36): within them the
// candidates are those of the unbounded generation (test/support/reference.ts,
// 29628bc); above the partner bound an endpoint is ranked against its
// rule-tier partners and at most the bound of the partners sharing a concept;
// pathological landscapes within the file limits stay linear.
import { FACTS_VERSION, extractFacts } from '@analyzr/bpmn-facts';
import type { Fact, ModelFacts, ProjectFacts } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import {
  CANDIDATE_PASS_BUDGET,
  DEFAULT_PARTNERS_PER_ENDPOINT,
  INDEX_ENTRIES_PER_PARTNER,
  candidatePass,
  generateCandidates,
  indexCandidates,
  partnerBound,
  projectCandidates,
  rankedPartners,
  textsOf,
} from '../src/candidates.ts';
import { canLink, indexLandscape, type Endpoint } from '../src/endpoints.ts';
import { compareStrings } from '../src/order.ts';
import { runRules } from '../src/rules.ts';
import { bestSimilarity, conceptBucket, textForm } from '../src/text.ts';
import {
  call,
  end,
  model,
  msgCatch,
  msgThrow,
  project,
  sigCatch,
  sigThrow,
  start,
} from './support/facts.ts';
import { generateCandidatesReference } from './support/reference.ts';

function random(seed: number) {
  let state = seed;
  const next = () => (state = (state * 48271) % 2147483647) / 2147483647;
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] as T;
  return { next, pick };
}

const NOUNS = [
  'Rechnung',
  'Invoice',
  'Auftrag',
  'Order',
  'Lieferung',
  'Zahlung',
  'Payment',
  'Mahnung',
  'Gutschrift',
  'Retoure',
  'Vertrag',
  'Kunde',
  'Lager',
  'Termin',
  'Antrag',
];
const VERBS = [
  'versendet',
  'sent',
  'eingegangen',
  'received',
  'freigegeben',
  'approved',
  'abgelehnt',
  'storniert',
  'geprüft',
  'angelegt',
  'gebucht',
  'bestätigt',
  'erstellt',
];

/**
 * A random landscape of `models` models: message, signal and trigger
 * endpoints with names from a small German/English vocabulary in variants,
 * calls to unique, duplicated, unknown and dynamic targets, collaborations
 * with message flows.
 */
function landscape(seed: number, models: number): ProjectFacts {
  const r = random(seed);
  const name = () => {
    const n = r.pick(NOUNS);
    const v = r.pick(VERBS);
    const variant = r.next();
    if (variant < 0.5) return `${n} ${v}`;
    if (variant < 0.75) return `${n}${v[0]?.toUpperCase() ?? ''}${v.slice(1)}`;
    return `${n.toLowerCase()}_${v}_${Math.floor(r.next() * 3)}`;
  };
  const out: ModelFacts[] = [];
  for (let m = 0; m < models; m++) {
    const key = `${r.pick(['vertrieb', 'finanzen', 'lager'])}/m${m}`;
    const two = r.next() < 0.3;
    const processes = [
      { id: m % 7 === 0 ? 'Process_Shared' : `Process_${m}`, name: name() },
      ...(two ? [{ id: `Process_${m}_b`, name: name(), participantName: name() }] : []),
    ];
    const facts: Array<(modelKey: string, defaultProcess: string) => Fact> = [];
    const flows: Array<{ id: string; from: string; to: string }> = [];
    for (let i = 0; i < 1 + Math.floor(r.next() * 4); i++) {
      const label = r.next() < 0.7 ? { label: name() } : {};
      facts.push(msgThrow(`T_${i}`, r.next() < 0.8 ? name() : null, label));
      facts.push(msgCatch(`C_${i}`, r.next() < 0.8 ? name() : null, label));
    }
    if (two) {
      facts.push(msgCatch('C_b', name(), { processId: `Process_${m}_b` }));
      flows.push({ id: 'Flow_1', from: 'T_0', to: 'C_b' });
    }
    if (r.next() < 0.4) facts.push(sigThrow('S_T', name()), sigCatch('S_C', name()));
    if (r.next() < 0.5) facts.push(end('End_1', name()), start('Start_1', name()));
    const targets = [
      'Process_Shared',
      `Process_${(m + 1) % models}`,
      'Process_Unbekannt',
      '${ziel}',
    ];
    if (r.next() < 0.6) facts.push(call('Call_1', r.pick(targets), { label: name() }));
    out.push(model(key, { processes, facts, messageFlows: flows }));
  }
  return project(...out);
}

/** The partners and refs of a landscape's endpoints, by `type|side|ref`. */
function endpointsOf(facts: ProjectFacts) {
  const index = indexLandscape(facts);
  return { index, all: Object.values(index.endpoints).flatMap((s) => [...s.from, ...s.to]) };
}

describe('candidates within the bounds', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])(
    'random landscape %i: the unbounded generation’s candidates, with and without a focus',
    (seed) => {
      const facts = landscape(seed, 8 + seed * 3);
      const fans = [...rankedPartners(indexCandidates(facts)).values()].map((p) => p.length);
      expect(Math.max(...fans)).toBeLessThanOrEqual(DEFAULT_PARTNERS_PER_ENDPOINT);
      expect(generateCandidates(facts)).toEqual(generateCandidatesReference(facts));
      const prepared = indexCandidates(facts);
      for (const { modelKey } of facts.models) {
        expect(generateCandidates(facts, modelKey, undefined, prepared), modelKey).toEqual(
          generateCandidatesReference(facts, modelKey),
        );
      }
    },
    30_000,
  );
});

/**
 * One throw `send/m#T` („Rechnung versendet“) and `k` receivers, each a model
 * with one catch: every third shares the concept „Rechnung“ (`invoice`), the
 * first one has the same message name (a key pair), the rest share nothing.
 */
function fanOut(k: number): ProjectFacts {
  const receivers = Array.from({ length: k }, (_, i) => {
    const key = `recv/m${String(i).padStart(3, '0')}`;
    const message =
      i === 0 ? 'RechnungVersendet' : i % 3 === 0 ? `Rechnung Kopie ${i}` : `Lagerbestand ${i}`;
    return model(key, {
      processes: [{ id: `Process_${i}` }],
      facts: [msgCatch('C', message, { label: message })],
    });
  });
  const sender = model('send/m', {
    processes: [{ id: 'Process_Send' }],
    facts: [msgThrow('T', 'RechnungVersendet', { label: 'Rechnung versendet' })],
  });
  return project(sender, ...receivers);
}

describe('the partner bound', () => {
  const cap = DEFAULT_PARTNERS_PER_ENDPOINT;
  const throwOf = (facts: ProjectFacts) =>
    rankedPartners(indexCandidates(facts)).get('message|from|send/m#T') ?? [];

  it('ranks an endpoint with exactly the bound of compatible partners against all of them', () => {
    const facts = fanOut(cap);
    expect(throwOf(facts)).toHaveLength(cap);
    expect(generateCandidates(facts, 'send/m')).toEqual(
      generateCandidatesReference(facts, 'send/m'),
    );
    expect(generateCandidates(facts)).toEqual(generateCandidatesReference(facts));
  });

  it('ranks one with a partner more against its rule-tier partners and those sharing a concept', () => {
    const facts = fanOut(cap + 1);
    const partners = throwOf(facts);
    const sharing = Array.from({ length: cap + 1 }, (_, i) => i)
      .filter((i) => i === 0 || i % 3 === 0)
      .map((i) => `recv/m${String(i).padStart(3, '0')}#C`);
    expect(partners).toEqual(sharing);
    const focused = generateCandidates(facts, 'send/m');
    expect(focused.every((c) => sharing.includes(c.to))).toBe(true);
    // The key pair stays, and so do the top 5 lexical matches: all of them share a concept.
    const reference = generateCandidatesReference(facts, 'send/m');
    expect(focused.filter((c) => c.basis !== 'compatible')).toEqual(
      reference.filter((c) => c.basis !== 'compatible'),
    );
    // Each receiver has one partner and emits its pair itself, so the whole project's
    // candidates are unchanged.
    expect(generateCandidates(facts)).toEqual(generateCandidatesReference(facts));
  });

  it('keeps the bound of partners it meets that rank first, by score, Jaccard and ref', () => {
    const facts = fanOut(30);
    const options = { partnersPerEndpoint: 4 };
    const partners = rankedPartners(indexCandidates(facts), options).get('message|from|send/m#T');
    // m000 is the rule-tier partner (beyond the bound). Of the nine sharing „Rechnung“, „Rechnung
    // Kopie 3“ … „Kopie 9“ score highest (the shortest names), then m012 before m015 … by score.
    const reference = generateCandidatesReference(facts, 'send/m')
      .filter((c) => c.from === 'send/m#T' && c.to !== 'recv/m000#C')
      .slice(0, 4)
      .map((c) => c.to);
    expect(partners).toEqual(['recv/m000#C', ...reference].sort());
    expect(reference).toEqual(['recv/m003#C', 'recv/m006#C', 'recv/m009#C', 'recv/m012#C']);
    // A partner sharing more concepts outranks them all, though last by ref.
    const twoConcepts = project(
      ...fanOut(30).models,
      model('recv/zz', {
        processes: [{ id: 'Process_zz' }],
        facts: [msgCatch('C', 'Rechnung versendet Kopie', { label: 'Rechnung versendet Kopie' })],
      }),
    );
    expect(
      rankedPartners(indexCandidates(twoConcepts), options).get('message|from|send/m#T'),
    ).toEqual(['recv/m000#C', 'recv/m003#C', 'recv/m006#C', 'recv/m009#C', 'recv/zz#C']);
  });

  /**
   * One throw `send/m#T` named `name` and 60 receivers „Blimp 0“ … „Blimp 59“,
   * which share only its concept `blimp`, and last by ref the receivers
   * labelled `best` (of other message names: no key pair).
   */
  const blimps = (name: string, ...best: string[]): ProjectFacts =>
    project(
      model('send/m', {
        processes: [{ id: 'Process_Send' }],
        facts: [msgThrow('T', name, { label: name })],
      }),
      ...Array.from({ length: 60 }, (_, i) =>
        model(`recv/m${String(i).padStart(2, '0')}`, {
          processes: [{ id: `Process_${i}` }],
          facts: [msgCatch('C', `Blimp ${i}`, { label: `Blimp ${i}` })],
        }),
      ),
      ...best.map((text, i) =>
        model(`zz/m${i}`, {
          processes: [{ id: `Process_zz${i}` }],
          facts: [msgCatch('C', `Ziel ${i}`, { label: text })],
        }),
      ),
    );

  it('reads the rarest bucket first, so a common one does not use up its visits', () => {
    // 4 partners admit 32 entries; „Blimp“'s bucket holds 61, „Quorx“'s one: the best partner.
    const options = { partnersPerEndpoint: 4 };
    expect(4 * INDEX_ENTRIES_PER_PARTNER).toBeLessThan(61);
    const facts = blimps('Quorx Blimp', 'Quorx Blimp Zeta');
    const partners = rankedPartners(indexCandidates(facts), options).get('message|from|send/m#T');
    expect(partners).toContain('zz/m0#C');
    expect(partners).toHaveLength(4);
    const best = generateCandidates(facts, 'send/m', options).find((c) => c.from === 'send/m#T');
    expect(best).toMatchObject({ to: 'zz/m0#C', basis: 'lexical' });
  });

  it('reads the partners with a text of the same words first: they score 1', () => {
    // „Blimp“ has one bucket, of 62 entries; the receiver named „Blimp“ is the last by ref.
    const options = { partnersPerEndpoint: 4 };
    const facts = blimps('Blimp', 'Lager', 'Blimp');
    const partners = rankedPartners(indexCandidates(facts), options).get('message|from|send/m#T');
    expect(partners).toContain('zz/m1#C');
    const best = generateCandidates(facts, 'send/m', options).find((c) => c.from === 'send/m#T');
    expect(best).toMatchObject({ to: 'zz/m1#C', basis: 'lexical', score: 1 });
  });

  it('scores a partner whose bound ties the last one kept: it may rank first by ref', () => {
    // „Quorx“ (rarest bucket, met first) and „Blimp“ score the same against „Quorx Blimp“, and the
    // most either can (the length bound is exact); „Blimp“ of `a/m` ranks first by ref.
    const receiver = (key: string, label: string) =>
      model(key, {
        processes: [{ id: `Process_${key}` }],
        facts: [msgCatch('C', `Ziel ${key}`, { label })],
      });
    const facts = project(
      model('send/m', {
        processes: [{ id: 'Process_Send' }],
        facts: [msgThrow('T', 'Quorx Blimp', { label: 'Quorx Blimp' })],
      }),
      receiver('a/m', 'Blimp'),
      receiver('b/m', 'Quorx'),
      ...Array.from({ length: 3 }, (_, i) => receiver(`c/m${i}`, `Blimp ${i}`)),
    );
    const reference = generateCandidatesReference(facts, 'send/m').filter(
      (c) => c.from === 'send/m#T',
    );
    expect(reference.slice(0, 2).map((c) => [c.to, c.score])).toEqual([
      ['a/m#C', reference[1]?.score],
      ['b/m#C', reference[0]?.score],
    ]);
    const partners = rankedPartners(indexCandidates(facts), { partnersPerEndpoint: 1 });
    expect(partners.get('message|from|send/m#T')).toEqual(['a/m#C']);
  });

  it('keeps for random landscapes the best partners of all it meets, as the unbounded ranking orders them', () => {
    let exact = 0;
    for (const seed of [21, 22, 23, 24]) {
      const facts = landscape(seed, 40);
      const cap = 3;
      const index = indexLandscape(facts);
      const ranked = rankedPartners(indexCandidates(facts), { partnersPerEndpoint: cap });
      const rules = new Set(runRules(facts).relations.map((r) => `${r.type}|${r.from}|${r.to}`));
      const formsOf = (e: Endpoint) => textsOf(index, e).map(textForm);
      const bucketsOf = (e: Endpoint) =>
        new Set(formsOf(e).flatMap((f) => f.concepts.map(conceptBucket)));
      for (const type of ['message', 'signal', 'trigger'] as const) {
        for (const side of ['from', 'to'] as const) {
          const own = index.endpoints[type][side];
          const others = index.endpoints[type][side === 'from' ? 'to' : 'from'];
          for (const self of own) {
            const oriented = (p: Endpoint): [Endpoint, Endpoint] =>
              side === 'from' ? [self, p] : [p, self];
            const linked = others.filter((p) => {
              const [f, t] = oriented(p);
              return p.process !== self.process && canLink(index, f, t);
            });
            const got = ranked.get(`${type}|${side}|${self.ref}`) ?? [];
            if (linked.length <= cap) {
              expect(got).toEqual(linked.map((p) => p.ref).sort(compareStrings));
              continue;
            }
            const isRule = (p: Endpoint) => {
              const [f, t] = oriented(p);
              return rules.has(`${type}|${f.ref}|${t.ref}`);
            };
            // The entries it would read: those of its same-words lists and of its buckets.
            const mine = bucketsOf(self);
            const words = new Set(formsOf(self).map((f) => f.words));
            const entries =
              others.filter((p) => formsOf(p).some((f) => f.words !== '' && words.has(f.words)))
                .length +
              others.reduce((n, p) => n + [...bucketsOf(p)].filter((b) => mine.has(b)).length, 0);
            if (entries > cap * INDEX_ENTRIES_PER_PARTNER) continue;
            exact++;
            const sharing = linked.filter(
              (p) => !isRule(p) && [...bucketsOf(p)].some((b) => mine.has(b)),
            );
            const best = sharing
              .map((p) => {
                const [f, t] = oriented(p);
                return { p, sim: bestSimilarity(formsOf(f), formsOf(t)) };
              })
              .sort(
                (a, b) =>
                  b.sim.score - a.sim.score ||
                  b.sim.jaccard - a.sim.jaccard ||
                  compareStrings(a.p.ref, b.p.ref),
              )
              .slice(0, cap)
              .map((x) => x.p.ref);
            const fixed = got.filter((ref) => {
              const p = others.find((o) => o.ref === ref);
              return p !== undefined && isRule(p);
            });
            expect(
              got.filter((ref) => !fixed.includes(ref)).sort(compareStrings),
              self.ref,
            ).toEqual(best.sort(compareStrings));
          }
        }
      }
    }
    // Enough endpoints above the bound that read all their entries to mean something.
    expect(exact).toBeGreaterThan(20);
  }, 60_000);

  it('holds for random landscapes with a small bound: compatible pairs, rule-tier pairs kept, one pass', () => {
    for (const seed of [11, 12, 13]) {
      const facts = landscape(seed, 30);
      const options = { partnersPerEndpoint: 3 };
      const prepared = indexCandidates(facts);
      const { index, all } = endpointsOf(facts);
      const byKey = new Map(all.map((e) => [`${e.type}|${e.side}|${e.ref}`, e]));
      const rules = new Set(runRules(facts).relations.map((r) => `${r.type}|${r.from}|${r.to}`));
      for (const [key, partners] of rankedPartners(prepared, options)) {
        const self = byKey.get(key);
        if (self === undefined) throw new Error(key);
        const fixed = partners.filter((p) =>
          rules.has(
            self.side === 'from'
              ? `${self.type}|${self.ref}|${p}`
              : `${self.type}|${p}|${self.ref}`,
          ),
        );
        expect(partners.length - fixed.length).toBeLessThanOrEqual(3);
      }
      const candidates = generateCandidates(facts, undefined, options, prepared);
      for (const c of candidates) {
        const from = byKey.get(`${c.type}|from|${c.from}`);
        const to = byKey.get(`${c.type}|to|${c.to}`);
        expect(from !== undefined && to !== undefined && canLink(index, from, to)).toBe(true);
      }
      // Rule-tier pairs are never lost to the bound.
      const kept = new Set(candidates.map((c) => `${c.type}|${c.from}|${c.to}`));
      for (const c of generateCandidatesReference(facts)) {
        if (c.basis === 'rule' || c.basis === 'key')
          expect(kept.has(`${c.type}|${c.from}|${c.to}`)).toBe(true);
      }
      // The focus models' candidates, the whole-project pass and the prepared index agree.
      const pass = projectCandidates(facts, options, indexCandidates(facts));
      expect(pass.candidates).toEqual(candidates);
      for (const { modelKey } of facts.models) {
        const own = generateCandidates(facts, modelKey, options);
        expect(pass.byFocus.get(modelKey) ?? [], modelKey).toEqual(
          own.filter((c) => c.basis !== 'compatible'),
        );
        for (const c of own) expect(kept.has(`${c.type}|${c.from}|${c.to}`)).toBe(true);
      }
    }
  }, 60_000);
});

describe('the pass budget', () => {
  it('lets every corpus-sized landscape keep the default bound and shrinks it with the weight', () => {
    expect(partnerBound(0)).toBe(DEFAULT_PARTNERS_PER_ENDPOINT);
    expect(partnerBound(CANDIDATE_PASS_BUDGET / DEFAULT_PARTNERS_PER_ENDPOINT)).toBe(
      DEFAULT_PARTNERS_PER_ENDPOINT,
    );
    // A file at the element limit, 49,980 endpoints of one text each (tasks-24990).
    expect(partnerBound(49_980)).toBe(6);
    // Five of them, the most one import holds.
    expect(partnerBound(5 * 49_980)).toBe(1);
    expect(partnerBound(CANDIDATE_PASS_BUDGET + 1)).toBe(0);
    expect(partnerBound(1_000, { passBudget: 4_500, partnersPerEndpoint: 3 })).toBe(3);
    expect(partnerBound(1_000, { passBudget: 4_500 })).toBe(4);
  });

  it('weighs a landscape by its texts: each one times the most an endpoint of the other side has', () => {
    const facts = fanOut(30);
    const { index, weight } = indexCandidates(facts);
    const texts = (side: 'from' | 'to') =>
      index.endpoints.message[side].map((e) => textsOf(index, e).length);
    const [from, to] = [texts('from'), texts('to')];
    const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
    expect(weight).toBe(sum(from) * Math.max(...to) + sum(to) * Math.max(...from));
    expect(weight).toBeGreaterThan(0);
  });

  it('ranks each endpoint against at most the budget’s bound and reports what it left out per model', () => {
    const facts = fanOut(30);
    const prepared = indexCandidates(facts);
    const options = { passBudget: 4 * prepared.weight + 1 };
    const pass = candidatePass(facts, options, prepared);
    expect(pass.bounds.partnersPerEndpoint).toBe(4);
    // Every endpoint (no calls here) of every relation type ranks.
    const endpoints = Object.values(prepared.index.endpoints);
    expect(pass.bounds.perspectives).toBe(
      endpoints.reduce((n, { from, to }) => n + from.length + to.length, 0),
    );
    // The throw: its rule-tier partner and 4 of the 30 it is compatible with ranked, 25 left out;
    // each receiver has one partner.
    expect([...pass.bounds.byModel]).toEqual([['send/m', { endpoints: 1, partners: 25 }]]);
    expect(rankedPartners(prepared, options).get('message|from|send/m#T')).toHaveLength(5);
    // The pass's views: the whole landscape's candidates, each focus model's of every basis and
    // of a basis other than `compatible`.
    expect(pass.candidates).toEqual(generateCandidates(facts, undefined, options));
    for (const { modelKey } of facts.models) {
      const own = generateCandidates(facts, modelKey, options);
      expect(pass.around.get(modelKey) ?? [], modelKey).toEqual(own);
      expect(pass.byFocus.get(modelKey) ?? [], modelKey).toEqual(
        own.filter((c) => c.basis !== 'compatible'),
      );
    }
  });

  it('reports nothing left out within the bound', () => {
    const facts = landscape(3, 17);
    expect([...candidatePass(facts).bounds.byModel]).toEqual([]);
  });
});

/** One model of `body`'s processes, as the server reads an uploaded file. */
async function fileFacts(modelKey: string, body: string): Promise<ModelFacts> {
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" ' +
    `targetNamespace="http://example.org/bpmn" id="D">${body}</bpmn:definitions>`;
  const r = await extractFacts(xml, { modelKey });
  return {
    modelKey,
    factsVersion: FACTS_VERSION,
    processes: r.processes,
    facts: r.facts,
    messageFlows: r.messageFlows,
  };
}

const repeat = (n: number, element: (i: number) => string) =>
  Array.from({ length: n }, (_, i) => element(i)).join('');

/**
 * Send and receive tasks without a name or a message (blind review 12): process P with `n` of
 * each, process Q with `q`; every endpoint of P has Q's `q` partners, none with a text.
 */
const textless = (n: number, q: number) =>
  fileFacts(
    'textless/m',
    `<bpmn:process id="P">${repeat(n, (i) => `<bpmn:sendTask id="S${i}"/><bpmn:receiveTask id="R${i}"/>`)}</bpmn:process>` +
      `<bpmn:process id="Q">${repeat(q, (i) => `<bpmn:sendTask id="QS${i}"/><bpmn:receiveTask id="QR${i}"/>`)}</bpmn:process>`,
  );

/** Call activities without a name or `calledElement` in process P of each file, and `k` empty processes. */
const textlessCalls = (file: string, n: number, k: number) =>
  fileFacts(
    `calls/${file}`,
    `<bpmn:process id="P_${file}">${repeat(n, (i) => `<bpmn:callActivity id="C${i}"/>`)}</bpmn:process>` +
      repeat(k, (i) => `<bpmn:process id="E_${file}_${i}"/>`),
  );

/** The candidates of a pass that are not the rule tier's pairs. */
const ranked = (
  pass: ReturnType<typeof candidatePass>,
  prepared: ReturnType<typeof indexCandidates>,
) => pass.candidates.filter((c) => !prepared.fixed.has(`${c.type}|${c.from}|${c.to}`)).length;

describe('the pass budget bounds the candidates too (blind review 12)', () => {
  it('weighs an endpoint without a text as one: a textless file gets the bound of its endpoints', async () => {
    const facts = project(await textless(2000, 50));
    const prepared = indexCandidates(facts);
    // 4,100 endpoints, each counted as one text, the other side's most one (the processes P
    // and Q rank too, as call targets, but no call partners them).
    expect(prepared.perspectives).toBe(4102);
    expect(prepared.weight).toBe(4100);
    const options = { passBudget: 20_000 };
    expect(partnerBound(prepared.weight, options)).toBe(4);
    const pass = candidatePass(facts, options, prepared);
    // Weighed 0, every endpoint of P would rank Q's 50 partners and emit 30 of them: 120,000.
    expect(ranked(pass, prepared)).toBeLessThanOrEqual(options.passBudget);
    expect(pass.bounds.byModel.get('textless/m')?.endpoints).toBe(4100);
  }, 60_000);

  it('bounds the candidates of textless open calls in three files, each with empty processes', async () => {
    const facts = project(
      ...(await Promise.all(['a', 'b', 'c'].map((f) => textlessCalls(f, 1500, 32)))),
    );
    const prepared = indexCandidates(facts);
    // 4,500 calls (no text, counted as one) times the processes' most texts, plus 99 processes.
    expect(prepared.weight).toBeGreaterThanOrEqual(prepared.perspectives);
    const options = { passBudget: 30_000 };
    const pass = candidatePass(facts, options, prepared);
    // Weighed 0, each call would rank its 98 processes and emit 30: 135,000.
    expect(ranked(pass, prepared)).toBeLessThanOrEqual(options.passBudget);
  }, 60_000);

  it('keeps the candidates besides the rule tier’s within the budget for random landscapes', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const facts = landscape(seed, 40);
      const prepared = indexCandidates(facts);
      expect(prepared.weight, String(seed)).toBeGreaterThanOrEqual(prepared.perspectives);
      for (const passBudget of [prepared.weight, 3 * prepared.weight, 10 * prepared.weight]) {
        const pass = candidatePass(facts, { passBudget }, prepared);
        expect(ranked(pass, prepared), `${seed} ${passBudget}`).toBeLessThanOrEqual(passBudget);
      }
    }
  }, 60_000);
});

// Long random names: words of 1–9 letters, 1,000 characters (the key limit).
function longName(seed: number): string {
  const r = random(seed);
  let s = '';
  while (s.length < 1000) {
    const n = 1 + Math.floor(r.next() * 9);
    for (let i = 0; i < n; i++) s += String.fromCharCode(97 + Math.floor(r.next() * 26));
    s += ' ';
  }
  return s.slice(0, 1000);
}

/** n throws and n catches in two processes of one file, named by `nameOf`. */
function twoProcesses(n: number, nameOf: (side: 'T' | 'C', i: number) => string): ProjectFacts {
  return project(
    model('big/m', {
      processes: [{ id: 'P_Send' }, { id: 'P_Recv' }],
      facts: [
        ...Array.from({ length: n }, (_, i) =>
          msgThrow(`T_${i}`, nameOf('T', i), { label: '', processId: 'P_Send' }),
        ),
        ...Array.from({ length: n }, (_, i) =>
          msgCatch(`C_${i}`, nameOf('C', i), { label: '', processId: 'P_Recv' }),
        ),
      ],
    }),
  );
}

const longNames = (n: number) =>
  twoProcesses(n, (side, i) => longName((side === 'T' ? 1 : 100_000) + i));

/**
 * 12 words of 78 letters that share their first 72 and differ in a random
 * tail: every concept of every name falls into one bucket of the inverted
 * index, and comparing two of them reads 72 code units before they differ.
 */
function sharedPrefixName(seed: number): string {
  const r = random(seed);
  const tail = () => Array.from({ length: 6 }, () => r.pick([...'bcdfghjklmnpqrstvwxz'])).join('');
  return Array.from({ length: 12 }, () => `abcd${'x'.repeat(68)}${tail()}`).join(' ');
}
const sharedPrefixes = (n: number) =>
  twoProcesses(n, (side, i) => sharedPrefixName((side === 'T' ? 1 : 100_000) + i));
const distinct = (n: number) =>
  twoProcesses(n, (side, i) => `${side === 'T' ? 'Ausgang' : 'Eingang'} ${i}`);
const oneConcept = (n: number) => twoProcesses(n, (side, i) => `Bestellung ${side}${i}`);

/** Similarity computations of one pass: every endpoint against each partner it is ranked against. */
const scored = (facts: ProjectFacts) =>
  [...rankedPartners(indexCandidates(facts)).values()].reduce((n, p) => n + p.length, 0);

describe('pathological landscapes within the file limits', () => {
  const cap = DEFAULT_PARTNERS_PER_ENDPOINT;

  it.each([
    ['1,000-character names', longNames],
    ['a name of its own each', distinct],
    ['one shared concept', oneConcept],
    ['names sharing their first 72 letters', sharedPrefixes],
  ] as const)(
    '%s: at most the bound of partners per endpoint, at most linear in the endpoints',
    (_, make) => {
      for (const n of [4 * cap, 8 * cap]) {
        // Unbounded, each of the 2n endpoints is ranked against all n partners: 2n² computations.
        const count = scored(make(n));
        expect(count, String(n)).toBeLessThanOrEqual(2 * n * cap);
        expect(count, String(n)).toBeLessThan((2 * n * n) / 3);
      }
    },
    60_000,
  );

  it('looks a process up by its ref, not by scanning every process per endpoint', () => {
    const n = 2000;
    const facts = project(
      model('callers/m', {
        processes: [{ id: 'Caller' }],
        facts: [call('Call_1', 'missing-target', { label: 'Prüfung' })],
      }),
      model('big/m', {
        processes: Array.from({ length: n }, (_, i) => ({ id: `P_${i}`, name: `Ablauf ${i}` })),
      }),
    );
    const index = indexLandscape(facts);
    let reads = 0;
    const processes = new Proxy(index.processes, {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    const counted = { ...index, processes };
    const targets = index.endpoints.call.to;
    expect(targets).toHaveLength(n + 1);
    for (const e of targets) expect(textsOf(counted, e)).toContain(e.fact.keyRaw);
    // A scan per endpoint reads about n²/2 entries.
    expect(reads).toBeLessThanOrEqual(2 * (n + 1));
    // Every process is the open call's partner: from its own side, ranked against one.
    expect(projectCandidates(facts).candidates).toHaveLength(n);
  });

  /**
   * The densest file within the limits, `n` throws and `n` catches of 66
   * characters each (about 100 bytes per element of the 5 MB file at the
   * 50,000-element limit): random words after one shared concept,
   * „Rechnung“, so every endpoint has `n` compatible partners, all in one
   * bucket, and none of them scores high.
   */
  function dense(n: number, modelKey: string, seed: number) {
    const r = random(seed);
    const word = () =>
      Array.from({ length: 5 + Math.floor(r.next() * 5) }, () =>
        r.pick([...'abcdefghijklmnopqrstuvwxyz']),
      ).join('');
    const name = () => {
      let s = 'Rechnung';
      while (s.length < 66) s += ` ${word()}`;
      return s.slice(0, 66);
    };
    return model(modelKey, {
      processes: [{ id: 'P_Send' }, { id: 'P_Recv' }],
      facts: [
        ...Array.from({ length: n }, (_, i) =>
          msgThrow(`T_${i}`, null, { label: name(), processId: 'P_Send' }),
        ),
        ...Array.from({ length: n }, (_, i) =>
          msgCatch(`C_${i}`, null, { label: name(), processId: 'P_Recv' }),
        ),
      ],
    });
  }

  // About 20 s on an idle machine (owner decision 36: the server runs it in a worker).
  it('a file at the element limit, 25,000 + 25,000 endpoints: bound 6, at most 6 candidates each', () => {
    const facts = project(dense(25_000, 'dense/m', 1));
    const pass = candidatePass(facts);
    expect(pass.bounds.partnersPerEndpoint).toBe(6);
    expect(pass.bounds.byModel.get('dense/m')?.endpoints).toBe(50_000);
    expect(pass.candidates.length).toBeLessThanOrEqual(50_000 * 6);
  }, 240_000);

  // The whole pass over five such files takes about a minute and 1.3 GB (DEVELOPMENT.md); one
  // focus model's part of it is what a claim of that model reads.
  it('a landscape of five such files, the most one import holds: bound 1 for each focus model', () => {
    const facts = project(
      ...Array.from({ length: 5 }, (_, i) => dense(25_000, `dense/m${i}`, i + 1)),
    );
    const prepared = indexCandidates(facts);
    expect(partnerBound(prepared.weight)).toBe(1);
    const focused = generateCandidates(facts, 'dense/m2', undefined, prepared);
    expect(focused.length).toBeGreaterThan(0);
    expect(focused.length).toBeLessThanOrEqual(50_000);
  }, 240_000);

  // Unbounded these take hours (2,200 × 2,200 pairs of 1,000-character names, each
  // Levenshtein a million cells) and minutes; the bound is generous for a loaded machine.
  it('2,200 + 2,200 endpoints with 1,000-character names (a 5 MB file) within a minute', () => {
    const facts = longNames(2200);
    const pass = projectCandidates(facts);
    expect(pass.candidates.length).toBeLessThanOrEqual(2 * 2200 * 35);
  }, 60_000);

  // Comparing every concept with every one of 800 index entries per endpoint
  // (12 × 12 concepts of 78 letters) took minutes here.
  it('2,200 + 2,200 endpoints whose names share their first 72 letters within a minute', () => {
    const pass = projectCandidates(sharedPrefixes(2200));
    expect(pass.candidates.length).toBeLessThanOrEqual(2 * 2200 * 35);
  }, 60_000);

  it('2,000 + 2,000 endpoints with a name of their own each within a minute', () => {
    const pass = projectCandidates(distinct(2000));
    // Only the number is shared: each throw's one partner is the catch with its number.
    expect(pass.candidates).toHaveLength(2000);
    expect(pass.candidates.every((c) => c.basis === 'lexical')).toBe(true);
  }, 60_000);
});
