// The bound on pairs by a shared name (owner decision 35, „Grenze je Name,
// dann Befund“): above KEY_PAIRS_PER_NAME a name gives no pair and one
// `name-fan-out` finding; above KEY_PAIRS_TOTAL the names with the most pairs
// give theirs up first, one at a time („Größte Namen zuerst“, 2026-12-08).
import {
  Finding,
  type DerivedRelation,
  type Fact,
  type ProjectFacts,
  type Ref,
} from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import {
  KEY_PAIRS_PER_NAME,
  KEY_PAIRS_TOTAL,
  PAIR_BOUNDS,
  capNames,
  createPairAssessor,
  derivePlacementRules,
  fileStem,
  indexLandscape,
  keyPairs,
  nameKey,
  normalizeLabel,
  runRules,
  type CapReason,
  type NamePairs,
  type PairBounds,
} from '../src/index.ts';
import { callPairTier } from '../src/rules.ts';
import {
  call,
  model,
  msgCatch,
  msgThrow,
  project,
  ref,
  shuffled,
  sigCatch,
  sigThrow,
} from './support/facts.ts';

type FactBuilder = (modelKey: string, defaultProcess: string) => Fact;

/** `n` builders named `prefix0` … with `make`. */
const many = (n: number, make: (i: number) => FactBuilder): FactBuilder[] =>
  Array.from({ length: n }, (_, i) => make(i));

/** One name: `throws` throws in model `a/<prefix>`, `catches` catches in `b/<prefix>`. */
function fan(name: string, throws: number, catches: number, prefix = name) {
  return [
    model(`a/${prefix.toLowerCase()}`, {
      processes: [{ id: `Send_${prefix}` }],
      facts: many(throws, (i) => msgThrow(`T_${prefix}_${i}`, name)),
    }),
    model(`b/${prefix.toLowerCase()}`, {
      processes: [{ id: `Receive_${prefix}` }],
      facts: many(catches, (i) => msgCatch(`C_${prefix}_${i}`, name)),
    }),
  ];
}

const kinds = (findings: Finding[]) => findings.map((f) => f.kind);

/** A deterministic random source (Lehmer), `rand(n)` in `[0, n)`. */
function random(seed: number): (n: number) => number {
  let state = seed;
  return (n) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % n;
  };
}

/** The names `capNames` keeps. */
const keptOf = (names: readonly NamePairs[], capped: ReadonlyMap<string, CapReason>) =>
  new Set(names.filter((n) => n.pairs > 0 && !capped.has(n.key)).map((n) => n.key));

describe('capNames', () => {
  it('caps nothing while the names fit both bounds, every name above the bound per name', () => {
    expect(KEY_PAIRS_PER_NAME).toBe(100);
    expect(KEY_PAIRS_TOTAL).toBe(10_000);
    expect(PAIR_BOUNDS).toEqual({ perName: 100, total: 10_000 });
    expect(capNames([])).toEqual(new Map());
    const counts = [1, 4, 100, 101, 4_000_000].map((pairs, i) => ({ key: `n${i}`, pairs }));
    expect(capNames(counts)).toEqual(
      new Map([
        ['n3', 'name'],
        ['n4', 'name'],
      ]),
    );
    const hundred = Array.from({ length: 100 }, (_, i) => ({ key: `n${i}`, pairs: 100 }));
    expect(capNames(hundred)).toEqual(new Map());
  });

  it('caps the names with the most pairs first, ties by key, until the rest fit', () => {
    const bounds = { perName: 100, total: 10 };
    const names = (counts: Record<string, number>) =>
      Object.entries(counts).map(([key, pairs]) => ({ key, pairs }));
    // 3 + 5 + 3 + 4 + 5 = 20: both 5s go (b before e), 3 + 3 + 4 = 10 fits.
    expect(capNames(names({ a: 3, b: 5, c: 3, d: 4, e: 5 }), bounds)).toEqual(
      new Map([
        ['b', 'landscape'],
        ['e', 'landscape'],
      ]),
    );
    // Two names of 6 do not fit 10: the first by key goes, the other stays.
    expect(capNames(names({ y: 6, x: 6 }), bounds)).toEqual(new Map([['x', 'landscape']]));
    // Names above the bound per name never count towards the total.
    expect(capNames(names({ a: 10, b: 200 }), bounds)).toEqual(new Map([['b', 'name']]));
    // A name without pairs is never capped, even when nothing else fits.
    expect(capNames(names({ a: 0, b: 11 }), { perName: 100, total: 10 })).toEqual(
      new Map([['b', 'landscape']]),
    );
    expect(() => capNames(names({ a: 1 }).concat({ key: 'a', pairs: 2 }))).toThrow(
      /more than once/,
    );
  });

  it('depends only on the names: any order gives the same caps', () => {
    const rand = random(11);
    for (let round = 0; round < 50; round++) {
      const names = Array.from({ length: 1 + rand(30) }, (_, i) => ({
        key: `n${rand(1000)}_${i}`,
        pairs: rand(20),
      }));
      const bounds = { perName: 15, total: 1 + rand(150) };
      const reversed = capNames([...names].reverse(), bounds);
      expect(capNames(names, bounds)).toEqual(reversed);
    }
  });

  it('one pair more or less changes at most one name kept and one name capped', () => {
    // The cliff the owner rejected (2026-12-08): one pair more in a full landscape
    // capped every name of the largest count. Now one pair costs at most one
    // name's pairs, and it may bring back at most one name.
    const rand = random(23);
    const bounds = { perName: 12, total: 60 };
    let crossed = 0;
    for (let round = 0; round < 400; round++) {
      const before = Array.from({ length: 1 + rand(14) }, (_, i) => ({
        key: `n${i}`,
        pairs: 1 + rand(bounds.perName + 2),
      }));
      const target = rand(before.length + 1);
      const after =
        target === before.length
          ? [...before, { key: 'new', pairs: 1 }]
          : before.map((n, i) => (i === target ? { ...n, pairs: n.pairs + 1 } : n));
      const keptBefore = keptOf(before, capNames(before, bounds));
      const keptAfter = keptOf(after, capNames(after, bounds));
      const lost = [...keptBefore].filter((k) => !keptAfter.has(k));
      const gained = [...keptAfter].filter((k) => !keptBefore.has(k) && k !== 'new');
      expect(lost.length, JSON.stringify({ before, after })).toBeLessThanOrEqual(1);
      expect(gained.length, JSON.stringify({ before, after })).toBeLessThanOrEqual(1);
      if (lost.length + gained.length > 0) crossed++;
    }
    expect(crossed).toBeGreaterThan(20);
  });
});

describe('runRules: a message name above the bound (owner decision 35)', () => {
  it('keeps every pair of a name with exactly KEY_PAIRS_PER_NAME pairs', () => {
    const { relations, findings } = runRules(project(...fan('Bestellung', 10, 10)));
    expect(relations).toHaveLength(100);
    expect(relations.every((r) => r.type === 'message' && r.tier === 'key')).toBe(true);
    expect(findings).toEqual([]);
  });

  it('gives no pair and one finding one pair above it, naming senders and receivers', () => {
    const { relations, findings } = runRules(project(...fan('Bestellung', 1, 101)));
    expect(relations).toEqual([]);
    expect(kinds(findings)).toEqual(['name-fan-out']);
    const [f] = findings;
    expect(() => Finding.parse(f)).not.toThrow();
    expect(f?.refs).toHaveLength(102);
    expect(f?.refs).toEqual([...(f?.refs ?? [])].sort());
    expect(f?.refs).toContain(ref('a/bestellung', 'T_Bestellung_0'));
    expect(f?.refs).toContain(ref('b/bestellung', 'C_Bestellung_100'));
    expect(f?.detail).toBe(
      'Nachricht „Bestellung“ wird von 1 Element geworfen und von 101 Elementen in anderen ' +
        'Prozessen gefangen; das sind 101 mögliche Paare. Die Regeln schlagen je Name höchstens ' +
        '100 Paare vor, für diesen Namen darum keines; welche zusammengehören, entscheidet ein Mensch.',
    );
  });

  it('counts large fan-outs without pairing them, in German notation', () => {
    const { relations, findings } = runRules(project(...fan('M', 2000, 2000)));
    expect(relations).toEqual([]);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.refs).toHaveLength(4000);
    expect(findings[0]?.detail).toContain(
      'wird von 2.000 Elementen geworfen und von 2.000 Elementen in anderen Prozessen gefangen; ' +
        'das sind 4.000.000 mögliche Paare.',
    );
  });

  it('reports no end of a capped name as dangling or unmatched, but one without any partner', () => {
    const [send, receive] = fan('Bestellung', 2, 60);
    if (!send || !receive) throw new Error('fan');
    // A throw whose only catches by name are in its own process stays dangling.
    const local = model('c/local', {
      processes: [{ id: 'Process_C' }],
      facts: [
        msgThrow('T_Local', 'Lokal'),
        msgCatch('C_Local', 'Lokal', { element: 'bpmn:IntermediateCatchEvent' }),
      ],
    });
    const { findings } = runRules(project(send, receive, local));
    expect(findings.map((f) => `${f.kind} ${f.refs.length}`)).toEqual([
      'dangling-throw 1',
      'name-fan-out 62',
      'unmatched-catch 1',
    ]);
  });

  it('counts exactly: pairs inside one process and pairs a message flow joins do not count', () => {
    // 11 throws × 11 catches = 121, less 20 inside one process and 10 joined by
    // message flows: 91 pairs, within the bound although 121 would not be.
    const collab = model('x/collab', {
      processes: [{ id: 'Process_A' }, { id: 'Process_B' }],
      facts: [
        ...many(10, (i) => msgThrow(`T${i}`, 'Auftrag', { processId: 'Process_A' })),
        msgThrow('T_B', 'Auftrag', { processId: 'Process_B' }),
        ...many(10, (i) => msgCatch(`C${i}`, 'Auftrag', { processId: 'Process_B' })),
        msgCatch('C_A', 'Auftrag', { processId: 'Process_A' }),
      ],
      messageFlows: Array.from({ length: 10 }, (_, i) => ({
        id: `Flow_${i}`,
        from: `T${i}`,
        to: `C${i}`,
      })),
    });
    const index = indexLandscape(project(collab));
    expect(keyPairs(index, 'message')).toHaveLength(91);
    expect(runRules(project(collab)).relations).toHaveLength(91);
  });

  it('keeps the pairs of the names within the bound next to a capped one', () => {
    const pf = project(
      ...fan('Bestellung', 1, 101),
      ...fan('Rechnung', 2, 3),
      model('c/signals', {
        processes: [{ id: 'Process_S' }],
        facts: [sigThrow('S_Throw', 'Rückruf')],
      }),
      model('d/signals', {
        processes: [{ id: 'Process_T' }],
        facts: [sigCatch('S_Catch', 'Rueckruf')],
      }),
    );
    const { relations, findings } = runRules(pf);
    expect(
      relations.map((r) => `${r.type} ${String(r.attrs['messageName'] ?? r.attrs['signalName'])}`),
    ).toEqual([...Array.from({ length: 6 }, () => 'message Rechnung'), 'signal Rückruf']);
    expect(kinds(findings)).toEqual(['name-fan-out']);
    expect(runRules(shuffled(pf))).toEqual(runRules(pf));
  });

  it('bounds signals the same way, matching names by nameKey', () => {
    const pf = project(
      model('a/sig', {
        processes: [{ id: 'Process_A' }],
        facts: many(11, (i) =>
          sigThrow(`S${i}`, i % 2 === 0 ? 'Monatsabschluss' : 'monats_abschluss'),
        ),
      }),
      model('b/sig', {
        processes: [{ id: 'Process_B' }],
        facts: many(10, (i) => sigCatch(`R${i}`, 'MONATSABSCHLUSS')),
      }),
    );
    const { relations, findings } = runRules(pf);
    expect(relations).toEqual([]);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.kind).toBe('name-fan-out');
    expect(findings[0]?.detail).toMatch(
      /^Signal „Monatsabschluss“ wird von 11 Elementen geworfen und von 10 Elementen in anderen Prozessen gefangen; das sind 110 mögliche Paare\./,
    );
  });

  it('past KEY_PAIRS_TOTAL caps the names with the most pairs first, one at a time', () => {
    // 100 names of 100 pairs each: exactly 10,000 pairs, all kept.
    const names = Array.from({ length: 101 }, (_, i) => `N${String(i).padStart(3, '0')}`);
    const hundred = names.slice(1).flatMap((n) => fan(n, 10, 10));
    const full = runRules(project(...hundred));
    expect(full.relations).toHaveLength(10_000);
    expect(full.findings).toEqual([]);

    // One model with one pair of a new name (the cliff of 2026-12-08, which
    // capped all 10,000): the first of the largest names by key gives way.
    const onePair = runRules(project(...hundred, ...fan('Klein', 1, 1)));
    expect(onePair.relations).toHaveLength(9_901);
    expect(kinds(onePair.findings)).toEqual(['name-fan-out']);
    expect(onePair.findings[0]?.refs).toEqual([
      ...Array.from({ length: 10 }, (_, i) => ref('a/n001', `T_N001_${i}`)),
      ...Array.from({ length: 10 }, (_, i) => ref('b/n001', `C_N001_${i}`)),
    ]);
    expect(onePair.findings[0]?.detail).toBe(
      'Nachricht „N001“ wird von 10 Elementen geworfen und von 10 Elementen in anderen ' +
        'Prozessen gefangen; das sind 100 mögliche Paare. Mit allen Namen hätte die Landschaft ' +
        'mehr als 10.000 solcher Paare; darum schlagen die Regeln für die Namen mit den meisten ' +
        'Paaren keine vor, für diesen Namen auch nicht; welche zusammengehören, entscheidet ein ' +
        'Mensch.',
    );
    const lost = new Set(full.relations.map((r) => `${r.from} ${r.to}`));
    for (const r of onePair.relations) lost.delete(`${r.from} ${r.to}`);
    expect(lost.size).toBe(100);
    expect([...lost].every((pair) => pair.startsWith('a/n001#'))).toBe(true);

    // 101 names of 100 pairs: one gives way. One more name of 2 pairs: a second one.
    const all = names.flatMap((n) => fan(n, 10, 10));
    const over = runRules(project(...all));
    expect(over.relations).toHaveLength(10_000);
    expect(over.findings.map((f) => f.refs[0])).toEqual([ref('a/n000', 'T_N000_0')]);
    const mixed = runRules(project(...all, ...fan('Klein', 1, 2)));
    expect(mixed.relations).toHaveLength(9_902);
    expect(mixed.findings.map((f) => f.refs[0])).toEqual([
      ref('a/n000', 'T_N000_0'),
      ref('a/n001', 'T_N001_0'),
    ]);
    expect(mixed.relations.filter((r) => r.attrs['messageName'] === 'Klein')).toHaveLength(2);
    expect(runRules(shuffled(project(...all, ...fan('Klein', 1, 2))))).toEqual(mixed);
  });
});

describe('runRules: call targets above the bound', () => {
  it('gives no proposal for an id 101 processes share, one finding, the duplicate finding kept', () => {
    const copies = Array.from({ length: 101 }, (_, i) =>
      model(`copies/c${String(i).padStart(3, '0')}`, { processes: [{ id: 'Process_Shared' }] }),
    );
    const caller = model('ops/caller', {
      processes: [{ id: 'Process_Caller' }],
      facts: [call('Call_Shared', 'Process_Shared')],
    });
    const { relations, findings } = runRules(project(caller, ...copies));
    expect(relations).toEqual([]);
    expect(kinds(findings)).toEqual(['duplicate-process-id', 'name-fan-out']);
    expect(findings[1]?.refs).toHaveLength(102);
    expect(findings[1]?.detail).toBe(
      'Aufrufziel „Process_Shared“: 1 Aufrufaktivität ruft es auf, 101 Prozesse haben diese ID; ' +
        'das sind 101 mögliche Paare. Die Regeln schlagen je Name höchstens 100 Paare vor, für ' +
        'diesen Namen darum keines; welche zusammengehören, entscheidet ein Mensch.',
    );
  });

  it('keeps the proposals of 50 calls to an id two processes share: 100 pairs', () => {
    const copies = [
      model('copies/a', { processes: [{ id: 'Process_Shared' }] }),
      model('copies/b', { processes: [{ id: 'Process_Shared' }] }),
    ];
    const caller = model('ops/caller', {
      processes: [{ id: 'Process_Caller' }],
      facts: many(50, (i) => call(`Call_${i}`, 'Process_Shared')),
    });
    const { relations } = runRules(project(caller, ...copies));
    expect(relations).toHaveLength(100);
    expect(relations.every((r) => r.confidence === 0.5 && r.tier === 'key')).toBe(true);
  });

  it('bounds matches by file stem and process name, with unresolved-call per call kept', () => {
    const targets = Array.from({ length: 11 }, (_, i) =>
      model(`stems/x${i}/rechnung`, { processes: [{ id: `Process_${i}` }] }),
    );
    const caller = model('ops/caller', {
      processes: [{ id: 'Process_Caller' }],
      facts: many(10, (i) => call(`Call_${i}`, 'Rechnung')),
    });
    const { relations, findings } = runRules(project(caller, ...targets));
    expect(relations).toEqual([]);
    expect(findings.filter((f) => f.kind === 'unresolved-call')).toHaveLength(10);
    const fanOut = findings.find((f) => f.kind === 'name-fan-out');
    expect(fanOut?.refs).toHaveLength(21);
    expect(fanOut?.detail).toMatch(
      /^Aufrufziel „Rechnung“ passt zu keiner Prozess-ID, nach Dateinamen oder Prozessnamen aber zu 11 Prozessen; mit 10 Aufrufaktivitäten sind das 110 mögliche Paare\./,
    );
    // Ten targets: 100 proposals, as before the bound.
    const within = runRules(project(caller, ...targets.slice(0, 10)));
    expect(within.relations).toHaveLength(100);
    expect(within.findings.map((f) => f.kind)).not.toContain('name-fan-out');
  });
});

describe('runRules: an agent proposal of a call keeps its tier above the bound', () => {
  // The assessor judges a call on its pair, not by the rule tier's relations, which
  // a capped name no longer has (review of 2026-12-08, „5 fixen“).
  const caller = model('ops/caller', {
    processes: [{ id: 'Process_Caller' }],
    facts: [
      ...many(10, (i) => call(`Call_${i}`, 'Rechnung')),
      ...many(10, (i) => call(`Name_${i}`, 'Abrechnung')),
      ...many(10, (i) => call(`Dup_${i}`, 'Process_Shared')),
    ],
  });
  const stems = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      model(`stems/x${i}/rechnung`, { processes: [{ id: `Process_${i}`, name: 'Abrechnung' }] }),
    );
  const shared = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      model(`shared/s${i}`, { processes: [{ id: 'Process_Shared', name: 'Gemeinsam' }] }),
    );

  it.each([
    [10, 'within'],
    [11, 'above'],
  ])(
    '%i targets each (%s the bound): file stem key, process name lexical, duplicate id key',
    (n) => {
      const pf = project(caller, ...stems(n), ...shared(n));
      const fanOut = runRules(pf).findings.filter((f) => f.kind === 'name-fan-out');
      // 10 × 11 = 110 pairs per target name above the bound: all three capped.
      expect(fanOut).toHaveLength(n > 10 ? 3 : 0);
      const assess = createPairAssessor(pf);
      const tier = (from: Ref, to: Ref) => {
        const a = assess({ type: 'call', from, to });
        return a.ok ? a.tier : a.reason;
      };
      expect(tier('ops/caller#Call_0', 'stems/x0/rechnung#Process_0')).toBe('key');
      expect(tier('ops/caller#Name_0', 'stems/x0/rechnung#Process_0')).toBe('lexical');
      expect(tier('ops/caller#Dup_0', 'shared/s0#Process_Shared')).toBe('key');
      // A process neither by id nor by stem nor by name: by text only.
      expect(tier('ops/caller#Call_0', 'shared/s0#Process_Shared')).toBe('semantic');
    },
  );
});

/** The kinds of names a random landscape uses for messages and signals. */
const EVENT_NAMES = ['Auftrag', 'Rechnung', 'Mahnung', 'Lieferung', 'Storno', 'Retoure'];

/**
 * A random landscape of messages, signals and calls: `names` message or signal
 * names with 1 to `ends` throws and as many catches each, spread over 2 to 5
 * models of 1 to 3 processes whose ids repeat across models (duplicated ids)
 * and whose file stems and names some call targets match; message flows join
 * some ends inside a file; `calls` call activities with a constant, a dynamic
 * or an empty target.
 */
function randomLandscape(
  rand: (n: number) => number,
  o: { names: number; ends: number; calls: number },
): ProjectFacts {
  const ids = ['Process_A', 'Process_B', 'Process_C', 'Process_D', 'Process_E'];
  const stems = ['rechnung', 'mahnung', 'versand', 'lager', 'e-rechnung'];
  const processNames = ['Versand', 'Rechnung', 'Lagerhaltung'];
  const shapes = Array.from({ length: 2 + rand(4) }, (_, m) => {
    const pool = [...ids];
    const processes = Array.from({ length: 1 + rand(3) }, () => {
      const [id] = pool.splice(rand(pool.length), 1);
      return {
        id: id ?? 'Process_X',
        ...(rand(3) === 0 ? {} : { name: processNames[rand(processNames.length)] ?? 'x' }),
      };
    });
    return {
      key: `m${m}/${stems[rand(stems.length)] ?? 'x'}`,
      processes,
      facts: [] as FactBuilder[],
      events: [] as string[],
    };
  });
  let next = 0;
  const place = (make: (id: string, processId: string) => FactBuilder, event: boolean) => {
    const shape = shapes[rand(shapes.length)];
    if (shape === undefined) throw new Error('shape');
    const id = `E${next++}`;
    shape.facts.push(make(id, shape.processes[rand(shape.processes.length)]?.id ?? 'Process_X'));
    if (event) shape.events.push(id);
  };
  for (let k = 0; k < o.names; k++) {
    const signal = rand(3) === 0;
    const base = `${EVENT_NAMES[k % EVENT_NAMES.length] ?? 'x'}${Math.floor(k / EVENT_NAMES.length)}`;
    // Spellings that nameKey makes one name.
    const spelling = () => [base, base.toLowerCase(), base.toUpperCase()][rand(3)] ?? base;
    for (let i = 1 + rand(o.ends); i > 0; i--) {
      place(
        (id, processId) =>
          signal
            ? sigThrow(id, spelling(), { processId })
            : rand(10) === 0
              ? msgThrow(id, null, { processId })
              : msgThrow(id, spelling(), { processId }),
        true,
      );
    }
    for (let i = 1 + rand(o.ends); i > 0; i--) {
      place(
        (id, processId) =>
          signal
            ? sigCatch(id, spelling(), { processId })
            : msgCatch(id, spelling(), { processId }),
        true,
      );
    }
  }
  const targets = [
    ...ids,
    'Rechnung',
    'mahnung',
    'Versand',
    'Lagerhaltung',
    'Nirgends',
    '${x}',
    '',
    // Dynamic targets whose text would match a file stem or a process name.
    '${rechnung}',
    '#{versand}',
    // Word separators: the file stem `e-rechnung` and the process name `Lagerhaltung`
    // match by `nameKey` only (`normalizeKey` keeps a space).
    'E-Rechnung',
    'ERechnung',
    'Lager-Haltung',
  ];
  for (let i = 0; i < o.calls; i++) {
    const target = targets[rand(targets.length)] ?? '';
    place((id, processId) => call(id, target, { processId }), false);
  }
  return project(
    ...shapes.map((shape) =>
      model(shape.key, {
        processes: shape.processes,
        facts: shape.facts,
        messageFlows: Array.from({ length: shape.events.length === 0 ? 0 : rand(4) }, (_, f) => ({
          id: `F${f}`,
          from: shape.events[rand(shape.events.length)] ?? 'E0',
          to: shape.events[rand(shape.events.length)] ?? 'E0',
        })),
      }),
    ),
  );
}

interface ReferencePair {
  type: 'call' | 'message' | 'signal';
  from: string;
  to: string;
  /** The name the pair is by, as the rule tier keys it. */
  name: string;
}

/**
 * Every pair by a shared name without any bound: `keyPairs` for messages and
 * signals, and for calls the rule as it stood before owner decision 35 (a
 * constant target two or more processes have as id: every one of them; no
 * process has it as id: every process whose file stem or else name matches
 * it), never the caller's own process; plus the accepted unique calls.
 */
function referencePairs(pf: ProjectFacts): { pairs: ReferencePair[]; accepted: string[] } {
  const index = indexLandscape(pf);
  const pairs: ReferencePair[] = [];
  for (const type of ['message', 'signal'] as const) {
    for (const p of keyPairs(index, type)) {
      pairs.push({
        type,
        from: p.from.ref,
        to: p.to.ref,
        name: `${type}:${nameKey(p.from.name ?? '')}`,
      });
    }
  }
  const accepted: string[] = [];
  for (const c of index.endpoints.call.from) {
    const target = c.fact.keyRaw;
    if (c.fact.attrs.dynamic === true || target.trim() === '') continue;
    const matches = index.processesById.get(target) ?? [];
    const others = (list: readonly (typeof index.processes)[number][]) =>
      list.filter((p) => p.ref !== c.process && p.endpoint !== null);
    if (matches.length === 1) {
      for (const p of others(matches)) accepted.push(`${c.ref} ${p.ref}`);
    } else if (matches.length > 1) {
      for (const p of others(matches)) {
        pairs.push({ type: 'call', from: c.ref, to: p.ref, name: `call-id:${target}` });
      }
    } else {
      const key = nameKey(target);
      const indirect = index.processes.filter(
        (p) =>
          key !== '' &&
          (nameKey(fileStem(p.modelKey)) === key || (p.name !== null && nameKey(p.name) === key)),
      );
      for (const p of others(indirect)) {
        pairs.push({ type: 'call', from: c.ref, to: p.ref, name: `call-target:${key}` });
      }
    }
  }
  return { pairs, accepted: accepted.sort() };
}

/** The caps by the rule's wording, computed apart from `capNames`: the largest name, ties by key. */
function referenceCaps(counts: ReadonlyMap<string, number>, bounds: PairBounds) {
  const capped = new Map<string, CapReason>();
  const within = new Map<string, number>();
  for (const [name, n] of counts) {
    if (n > bounds.perName) capped.set(name, 'name');
    else within.set(name, n);
  }
  let sum = [...within.values()].reduce((a, b) => a + b, 0);
  while (sum > bounds.total) {
    let largest: [string, number] | undefined;
    for (const entry of within) {
      if (
        largest === undefined ||
        entry[1] > largest[1] ||
        (entry[1] === largest[1] && entry[0] < largest[0])
      ) {
        largest = entry;
      }
    }
    if (largest === undefined) break;
    capped.set(largest[0], 'landscape');
    within.delete(largest[0]);
    sum -= largest[1];
  }
  return capped;
}

/** The name a rule relation is by, as {@link referencePairs} keys it; `null` for an accepted call. */
function nameOfRelation(r: DerivedRelation): string | null {
  if (r.type === 'message') return `message:${nameKey(String(r.attrs['messageName']))}`;
  if (r.type === 'signal') return `signal:${nameKey(String(r.attrs['signalName']))}`;
  if (r.status === 'accepted') return null;
  const target = String(r.attrs['calledElement']);
  return r.attrs['match'] === 'duplicate-process-id'
    ? `call-id:${target}`
    : `call-target:${nameKey(target)}`;
}

const pairKey = (p: { type: string; from: string; to: string }) => `${p.type} ${p.from} ${p.to}`;

describe('runRules on random landscapes of messages, signals and calls', () => {
  const UNBOUNDED: PairBounds = { perName: Infinity, total: Infinity };

  /**
   * The rule tier's proposals are exactly every pair by a shared name less the
   * pairs of the capped names, whose findings name every end; the caps are
   * those of the rule's wording; the unbounded run gives every pair.
   */
  function check(pf: ProjectFacts, bounds: PairBounds, seen: Record<string, number>) {
    const index = indexLandscape(pf);
    const { pairs, accepted } = referencePairs(pf);
    const counts = new Map<string, number>();
    for (const p of pairs) counts.set(p.name, (counts.get(p.name) ?? 0) + 1);
    const caps = referenceCaps(counts, bounds);
    const result = runRules(pf, bounds);
    const unbounded = runRules(pf, UNBOUNDED);

    // Identity, not counts: the proposals are the reference pairs less the capped names.
    const proposed = result.relations.filter((r) => r.status === 'proposed');
    expect(proposed.map(pairKey).sort()).toEqual(
      pairs
        .filter((p) => !caps.has(p.name))
        .map(pairKey)
        .sort(),
    );
    expect(
      result.relations
        .filter((r) => r.status === 'accepted')
        .map((r) => `${r.from} ${r.to}`)
        .sort(),
    ).toEqual(accepted);
    // The unbounded run gives every pair, and the bounded one is it less the capped names.
    expect(
      unbounded.relations
        .filter((r) => r.status === 'proposed')
        .map(pairKey)
        .sort(),
    ).toEqual(pairs.map(pairKey).sort());
    expect(unbounded.findings.filter((f) => f.kind === 'name-fan-out')).toEqual([]);
    expect(result.relations).toEqual(
      unbounded.relations.filter((r) => {
        const name = nameOfRelation(r);
        return name === null || !caps.has(name);
      }),
    );
    const kept = [...counts].filter(([name]) => !caps.has(name));
    expect(kept.reduce((sum, [, n]) => sum + n, 0)).toBeLessThanOrEqual(bounds.total);

    // One finding per capped name, naming every end of its pairs, with its reason.
    const ends = new Map<string, Set<string>>();
    for (const p of pairs) {
      const set = ends.get(p.name) ?? new Set<string>();
      set.add(p.from).add(p.to);
      ends.set(p.name, set);
    }
    const landscape = 'Mit allen Namen hätte die Landschaft';
    expect(
      result.findings
        .filter((f) => f.kind === 'name-fan-out')
        .map((f) => `${f.detail.includes(landscape) ? 'landscape' : 'name'} ${f.refs.join(' ')}`)
        .sort(),
    ).toEqual(
      [...caps]
        .map(([name, reason]) => `${reason} ${[...(ends.get(name) ?? [])].sort().join(' ')}`)
        .sort(),
    );

    // Every other message or signal end without a partner and without a flow is reported.
    const partnered = new Set(
      pairs.filter((p) => p.type !== 'call').flatMap((p) => [p.from, p.to]),
    );
    const lonely = (['message', 'signal'] as const)
      .flatMap((type) => [...index.endpoints[type].from, ...index.endpoints[type].to])
      .map((e) => e.ref)
      .filter((r) => !partnered.has(r) && !index.messageFlowRefs.has(r));
    expect(
      result.findings
        .filter((f) => f.kind === 'dangling-throw' || f.kind === 'unmatched-catch')
        .flatMap((f) => f.refs)
        .sort(),
    ).toEqual(lonely.sort());
    expect(runRules(shuffled(pf), bounds)).toEqual(result);

    // The agents' call tier (`callPairTier`) is the unbounded rule tier's on every pair of a
    // call and a process: its relation's tier, and none where the rules give no relation (a
    // dynamic or empty target, the caller's own process, no match).
    const callTiers = new Map(
      unbounded.relations
        .filter((r) => r.type === 'call')
        .map((r) => [`${r.from} ${r.to}`, r.tier]),
    );
    for (const c of index.endpoints.call.from) {
      for (const p of index.processes) {
        expect(callPairTier(index, c, p), `${c.fact.keyRaw}: ${c.ref} ${p.ref}`).toBe(
          (p.endpoint === null ? undefined : callTiers.get(`${c.ref} ${p.endpoint.ref}`)) ?? null,
        );
      }
    }

    const count = (key: string) => (seen[key] = (seen[key] ?? 0) + 1);
    const within = [...counts].filter(([, n]) => n <= bounds.perName);
    count(within.reduce((sum, [, n]) => sum + n, 0) > bounds.total ? 'over' : 'under');
    const kindOf = (name: string) => name.slice(0, name.indexOf(':'));
    for (const [name, reason] of caps) count(`${kindOf(name)} ${reason}`);
    for (const [name] of kept) count(`${kindOf(name)} kept`);
    return unbounded;
  }

  it('under and over small bounds: every pair less the capped names, the agents tier unchanged', () => {
    const rand = random(7);
    const bounds = { perName: 12, total: 70 };
    const seen: Record<string, number> = {};
    for (let round = 0; round < 150; round++) {
      const pf = randomLandscape(rand, { names: 2 + rand(12), ends: 5, calls: rand(40) });
      const unbounded = check(pf, bounds, seen);
      // The tier an agent's proposal gets is the rule tier's, bound or not.
      const assess = createPairAssessor(pf);
      for (const r of unbounded.relations) {
        if (r.type === 'trigger') continue;
        const a = assess({ type: r.type, from: r.from, to: r.to });
        if (!a.ok) throw new Error(`${r.from} ${r.to}: ${a.reason}`);
        expect(a.tier).toBe(r.tier === 'lexical' && !a.signals.keyEqual ? 'lexical' : 'key');
      }
    }
    for (const key of [
      'under',
      'over',
      'message kept',
      'message name',
      'message landscape',
      'signal kept',
      'signal name',
      'signal landscape',
      'call-id kept',
      'call-id name',
      'call-id landscape',
      'call-target kept',
      'call-target name',
      'call-target landscape',
    ]) {
      expect(seen[key] ?? 0, `${key} in ${JSON.stringify(seen)}`).toBeGreaterThan(0);
    }
  });

  it('under and over KEY_PAIRS_TOTAL itself', () => {
    const rand = random(31);
    const seen: Record<string, number> = {};
    for (const names of [40, 140, 260, 330]) {
      check(randomLandscape(rand, { names, ends: 16, calls: 40 }), PAIR_BOUNDS, seen);
    }
    expect(seen['under'], JSON.stringify(seen)).toBeGreaterThan(0);
    expect(seen['over'], JSON.stringify(seen)).toBeGreaterThan(0);
    expect(seen['message landscape'], JSON.stringify(seen)).toBeGreaterThan(0);
    expect(seen['message name'], JSON.stringify(seen)).toBeGreaterThan(0);
  });
});

describe('derivePlacementRules: a step name above the bound', () => {
  const step = (id: string, name: string, link: string | null = null) => ({
    id,
    nameNorm: normalizeLabel(name),
    link,
  });

  it('gives no match by a name of more than 100 step × process pairs; links stay', () => {
    const processes = Array.from({ length: 101 }, (_, i) => ({
      ref: `p/${String(i).padStart(3, '0')}#P`,
      label: 'Einkauf',
    }));
    expect(
      derivePlacementRules(
        [step('s-einkauf', 'Einkauf'), step('s-link', 'Anders', 'analyzr:process/p/007#P')],
        processes,
      ),
    ).toEqual([
      { stepId: 's-link', processRef: 'p/007#P', byLink: true, byName: false, nameNorm: 'anders' },
    ]);
    expect(
      derivePlacementRules([step('s-einkauf', 'Einkauf')], processes.slice(0, 100)),
    ).toHaveLength(100);
  });

  it('past KEY_PAIRS_TOTAL the step names with the most matches give way first', () => {
    // 100 step names of 100 processes each: 10,000 matches, all kept; one more
    // name with one process (the cliff of 2026-12-08, which kept 1 match) costs
    // the first of the largest names in UTF-16 code unit order, „schritt 0“.
    const steps = Array.from({ length: 100 }, (_, i) => step(`s${i}`, `Schritt ${i}`));
    const processes = Array.from({ length: 100 }, (_, i) =>
      Array.from({ length: 100 }, (_, j) => ({ ref: `m${i}/p${j}#P`, label: `Schritt ${i}` })),
    ).flat();
    expect(derivePlacementRules(steps, processes)).toHaveLength(10_000);
    const plus = derivePlacementRules(
      [...steps, step('extra', 'Extra')],
      [...processes, { ref: 'x/extra#P', label: 'Extra' }],
    );
    expect(plus).toHaveLength(9_901);
    expect(plus.filter((m) => m.stepId === 's0')).toEqual([]);
    expect(plus.filter((m) => m.stepId === 'extra')).toHaveLength(1);
    expect(derivePlacementRules([...steps].reverse(), [...processes].reverse())).toHaveLength(
      10_000,
    );
    // Smaller bounds: the same rule.
    const two = [step('a', 'Einkauf'), step('b', 'Verkauf'), step('c', 'Lager')];
    const procs = [
      ...Array.from({ length: 3 }, (_, i) => ({ ref: `e/${i}#P`, label: 'Einkauf' })),
      ...Array.from({ length: 3 }, (_, i) => ({ ref: `v/${i}#P`, label: 'Verkauf' })),
      { ref: 'l/0#P', label: 'Lager' },
    ];
    expect(
      derivePlacementRules(two, procs, { perName: 100, total: 6 }).map((m) => m.stepId),
    ).toEqual(['b', 'b', 'b', 'c']);
  });

  it('counts steps of the same name: 2 steps × 51 processes is above the bound', () => {
    const processes = Array.from({ length: 51 }, (_, i) => ({ ref: `p/${i}#P`, label: 'Einkauf' }));
    expect(derivePlacementRules([step('s1', 'Einkauf'), step('s2', 'EINKAUF')], processes)).toEqual(
      [],
    );
    expect(
      derivePlacementRules([step('s1', 'Einkauf'), step('s2', 'EINKAUF')], processes.slice(0, 50)),
    ).toHaveLength(100);
  });
});
