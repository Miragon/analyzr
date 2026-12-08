// The bounds on candidate scoring (owner decision 36): within them the
// candidates are those of the unbounded generation (test/support/reference.ts,
// 29628bc); above the partner bound an endpoint is ranked against its
// rule-tier partners and at most the bound of the partners sharing a concept;
// pathological landscapes within the file limits stay linear.
import type { Fact, ModelFacts, ProjectFacts } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_PARTNERS_PER_ENDPOINT,
  generateCandidates,
  indexCandidates,
  projectCandidates,
  rankedPartners,
  textsOf,
} from '../src/candidates.ts';
import { canLink, indexLandscape } from '../src/endpoints.ts';
import { runRules } from '../src/rules.ts';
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

  it('keeps at most the bound of sharing partners, those sharing most concepts first', () => {
    const facts = fanOut(30);
    const options = { partnersPerEndpoint: 4 };
    const partners = rankedPartners(indexCandidates(facts), options).get('message|from|send/m#T');
    // m000 is the rule-tier partner (beyond the bound); m003… share one concept each.
    expect(partners).toEqual([
      'recv/m000#C',
      'recv/m003#C',
      'recv/m006#C',
      'recv/m009#C',
      'recv/m012#C',
    ]);
    const twoConcepts = project(
      ...fanOut(30).models,
      model('recv/zz', {
        processes: [{ id: 'Process_zz' }],
        facts: [msgCatch('C', 'Rechnung versendet Kopie', { label: 'Rechnung versendet Kopie' })],
      }),
    );
    expect(
      rankedPartners(indexCandidates(twoConcepts), options).get('message|from|send/m#T'),
    ).toContain('recv/zz#C');
  });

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
