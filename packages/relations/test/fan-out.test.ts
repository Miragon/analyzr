// The bound on pairs by a shared name (owner decision 35, „Grenze je Name,
// dann Befund“): above KEY_PAIRS_PER_NAME a name gives no pair and one
// `name-fan-out` finding; KEY_PAIRS_TOTAL lowers the bound per name.
import { Finding, type Fact } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import {
  KEY_PAIRS_PER_NAME,
  KEY_PAIRS_TOTAL,
  derivePlacementRules,
  indexLandscape,
  keyPairs,
  nameKey,
  normalizeLabel,
  pairLimit,
  runRules,
} from '../src/index.ts';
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

describe('pairLimit', () => {
  it('is the bound per name while the names within it fit the landscape bound', () => {
    expect(KEY_PAIRS_PER_NAME).toBe(100);
    expect(KEY_PAIRS_TOTAL).toBe(10_000);
    expect(pairLimit([])).toBe(100);
    expect(pairLimit([1, 4, 100, 101, 4_000_000])).toBe(100);
    expect(pairLimit(Array.from({ length: 100 }, () => 100))).toBe(100);
  });

  it('lowers the bound to the largest count whose names fit, equal counts alike', () => {
    // 3 + 3 + 4 = 10 fits a total of 10; the 5s would not.
    expect(pairLimit([3, 5, 3, 4, 5], 100, 10)).toBe(4);
    expect(pairLimit([3, 3, 5], 100, 10)).toBe(3);
    // Equal counts fare alike: two names of 6 do not fit 10, so neither keeps its pairs.
    expect(pairLimit([6, 6], 100, 10)).toBe(0);
    // Names above the bound per name never count towards the total.
    expect(pairLimit([10, 200], 100, 10)).toBe(100);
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

  it('lowers the bound for the whole landscape past KEY_PAIRS_TOTAL, equal names alike', () => {
    // 101 names of 100 pairs each: 10,100 pairs, all of one count, so none fits.
    const names = Array.from({ length: 101 }, (_, i) => `N${String(i).padStart(3, '0')}`);
    const full = names.flatMap((n) => fan(n, 10, 10));
    const all = runRules(project(...full));
    expect(all.relations).toEqual([]);
    expect(all.findings).toHaveLength(101);
    expect(all.findings[0]?.detail).toContain(
      'Mit allen Namen hätte die Landschaft mehr als 10.000 solcher Paare; darum schlagen die ' +
        'Regeln für keinen Namen Paare vor; welche zusammengehören, entscheidet ein Mensch.',
    );
    // One more name of 2 pairs fits: the bound per name becomes 2.
    const mixed = runRules(project(...full, ...fan('Klein', 1, 2)));
    expect(mixed.relations).toHaveLength(2);
    expect(mixed.findings).toHaveLength(101);
    expect(mixed.findings[0]?.detail).toContain(
      'darum schlagen die Regeln je Name höchstens 2 Paare vor, für diesen Namen keines;',
    );
  });

  it('agrees with keyPairs on random landscapes: the pairs within the bound, else the count', () => {
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % n;
    };
    const seen = { kept: 0, capped: 0 };
    for (let round = 0; round < 40; round++) {
      const models = Array.from({ length: 1 + rand(4) }, (_, m) => {
        const processes = Array.from({ length: 1 + rand(3) }, (_, p) => ({ id: `P${p}` }));
        const facts: FactBuilder[] = [];
        const ids: string[] = [];
        const events = rand(60);
        for (let i = 0; i < events; i++) {
          const name = ['Auftrag', 'auftrag', 'Rechnung', 'Mahnung'][rand(4)] ?? 'x';
          const processId = processes[rand(processes.length)]?.id ?? 'P0';
          const id = `E${i}`;
          ids.push(id);
          facts.push(
            rand(2) === 0 ? msgThrow(id, name, { processId }) : msgCatch(id, name, { processId }),
          );
        }
        const messageFlows = Array.from({ length: ids.length === 0 ? 0 : rand(10) }, (_, f) => ({
          id: `F${f}`,
          from: ids[rand(ids.length)] ?? 'E0',
          to: ids[rand(ids.length)] ?? 'E0',
        }));
        return model(`m/${m}`, { processes, facts, messageFlows });
      });
      const pf = project(...models);
      const index = indexLandscape(pf);
      const all = keyPairs(index, 'message');
      const byName = new Map<string, number>();
      for (const p of all) {
        const key = nameKey(p.from.name ?? '');
        byName.set(key, (byName.get(key) ?? 0) + 1);
      }
      const { relations, findings } = runRules(pf);
      const kept = [...byName.values()].filter((n) => n <= KEY_PAIRS_PER_NAME);
      expect(relations).toHaveLength(kept.reduce((a, b) => a + b, 0));
      const capped = [...byName.values()]
        .filter((n) => n > KEY_PAIRS_PER_NAME)
        .sort((a, b) => a - b);
      const reported = findings
        .filter((f) => f.kind === 'name-fan-out')
        .map((f) => Number(/das sind ([\d.]+) mögliche/.exec(f.detail)?.[1]?.replaceAll('.', '')))
        .sort((a, b) => a - b);
      expect(reported).toEqual(capped);
      seen.kept += kept.length;
      seen.capped += capped.length;

      // Every end of a pair is in a relation or a name-fan-out finding; every
      // other end without a message flow is dangling or unmatched.
      const ends = new Set(all.flatMap((p) => [p.from.ref, p.to.ref]));
      const covered = new Set([
        ...relations.flatMap((r) => [r.from, r.to]),
        ...findings.filter((f) => f.kind === 'name-fan-out').flatMap((f) => f.refs),
      ]);
      expect([...covered].sort()).toEqual([...ends].sort());
      const lonely = [...index.endpoints.message.from, ...index.endpoints.message.to]
        .map((e) => e.ref)
        .filter((r) => !ends.has(r) && !index.messageFlowRefs.has(r));
      const reportedLonely = findings
        .filter((f) => f.kind === 'dangling-throw' || f.kind === 'unmatched-catch')
        .flatMap((f) => f.refs);
      expect(reportedLonely.sort()).toEqual(lonely.sort());
    }
    expect(seen.kept).toBeGreaterThan(0);
    expect(seen.capped).toBeGreaterThan(0);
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
