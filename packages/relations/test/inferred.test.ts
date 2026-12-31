/**
 * The ends a model only hints at (M6 §3.12): a subprocess without content
 * where a process is drawn elsewhere, a task whose message flow joins a named
 * pool without a process. They get candidates and a verdict of their own, and
 * change nothing for the ends the models state.
 */
import type { Fact, Ref } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import {
  candidatePass,
  claimPairItems,
  claimPairQuota,
  claimPairTier,
  createPairAssessor,
  DEFAULT_COMPATIBLE_PER_INFERRED,
  DEFAULT_LEXICAL_PER_ENDPOINT,
  generateCandidates,
  hintedPairs,
  indexLandscape,
  inferredRoles,
  poolTalks,
  runRules,
} from '../src/index.ts';
import {
  call,
  end,
  flow,
  model,
  msgCatch,
  msgThrow,
  project,
  ref,
  shuffled,
  start,
  subprocess,
  task,
} from './support/facts.ts';

const SALES = 'vertrieb/verkauf';
const BILLS = 'finanzen/rechnung';
/** Drawn as people do: tasks that talk to pools, and a subprocess that is a process elsewhere. */
const sales = model(SALES, {
  processes: [{ id: 'P_Verkauf', name: 'Verkauf' }],
  facts: [
    task('Tell', 'Rechnung anfordern'),
    task('Hear', 'Rechnung entgegennehmen'),
    task('Both', 'Preis abstimmen'),
    task('Quiet', 'Rechnung prüfen'),
    task('Joined', 'Rechnung weiterleiten'),
    subprocess('Sub', 'Mahnwesen'),
    call('Open', '', { label: 'Mahnung' }),
    end('End', 'Verkauft'),
    flow('F1', { from: 'Tell', to: 'Pool', toPool: 'Finanzen' }),
    flow('F2', { from: 'Pool', to: 'Hear', fromPool: 'Finanzen' }),
    flow('F3', { from: 'Both', to: 'Pool', toPool: 'Finanzen' }),
    flow('F4', { from: 'Pool', to: 'Both', fromPool: 'Finanzen' }),
    // To a pool with a process, or without a name: neither has one to state.
    flow('F5', { from: 'Joined', to: 'Pool_Lager' }),
  ],
});
const bills = model(BILLS, {
  processes: [{ id: 'P_Rechnung', name: 'Rechnungsstellung' }],
  facts: [
    msgCatch('Start', 'Rechnung angefordert', { label: 'Rechnung angefordert' }),
    msgThrow('Out', 'Rechnung versendet', { label: 'Rechnung versendet' }),
    task('Send', 'Rechnung an Vertrieb senden'),
    flow('G1', { from: 'Send', to: 'Pool', toPool: 'Vertrieb' }),
  ],
});
const dunning = model('finanzen/mahnwesen', {
  processes: [{ id: 'P_Mahnwesen', name: 'Mahnwesen' }],
  facts: [start('Start', 'Rechnung offen')],
});
const landscape = project(sales, bills, dunning);
const at = (id: string): Ref => ref(SALES, id);

describe('poolTalks and inferredRoles', () => {
  const talks = poolTalks(sales.facts);
  const roles = (id: string) =>
    inferredRoles(sales.facts.find((f) => f.elementId === id) as Fact, talks).map(
      (r) => `${r.type} ${r.side}`,
    );

  it('read an empty subprocess as a caller, a task by its flows with named pools', () => {
    expect(roles('Sub')).toEqual(['call from']);
    expect(roles('Tell')).toEqual(['message from']);
    expect(roles('Hear')).toEqual(['message to']);
    expect(roles('Both')).toEqual(['message from', 'message to']);
  });

  it('see nothing in a task without such a flow, or in an end the model states', () => {
    for (const id of ['Quiet', 'Joined', 'Open', 'End', 'F1']) expect(roles(id), id).toEqual([]);
  });

  it('read thousands of flows at one task in no time, each pool once and in order', () => {
    const flows = Array.from({ length: 20_000 }, (_, i) =>
      flow(`F${i}`, { from: 'Tell', to: `Pool_${i}`, toPool: `Pool ${i % 15_000}` }),
    );
    const { facts } = model(SALES, { processes: [{ id: 'P', name: 'Verkauf' }], facts: flows });
    const began = performance.now();
    const pools = poolTalks(facts).get(at('Tell'));
    expect(performance.now() - began).toBeLessThan(2_000);
    expect(pools?.get('from')).toHaveLength(15_000);
    expect(pools?.get('from')?.slice(0, 3)).toEqual(['Pool 0', 'Pool 1', 'Pool 10']);
  });

  it('stay apart from the stated ends in the index, which rules read', () => {
    const { endpoints, inferred } = indexLandscape(landscape);
    expect(endpoints.call.from.map((e) => e.ref)).toEqual([at('Open')]);
    expect(inferred.call.from.map((e) => [e.ref, e.inferred])).toEqual([[at('Sub'), true]]);
    expect(inferred.message.from.map((e) => e.ref)).toEqual([
      ref(BILLS, 'Send'),
      at('Both'),
      at('Tell'),
    ]);
    expect(inferred.message.to.map((e) => e.ref)).toEqual([at('Both'), at('Hear')]);
    expect([...endpoints.message.from, ...endpoints.message.to].some((e) => e.inferred)).toBe(
      false,
    );
  });
});

describe('candidates of inferred ends', () => {
  const all = generateCandidates(landscape);
  const has = (type: string, from: Ref, to: Ref) =>
    all.some((c) => c.type === type && c.from === from && c.to === to);

  it('pair a subprocess with processes, a task with the messages of others', () => {
    expect(all.find((c) => c.from === at('Sub'))).toMatchObject({
      type: 'call',
      to: 'finanzen/mahnwesen#P_Mahnwesen',
      basis: 'lexical',
      score: 1,
    });
    expect(has('message', at('Tell'), ref(BILLS, 'Start'))).toBe(true);
    expect(has('message', ref(BILLS, 'Out'), at('Hear'))).toBe(true);
    // Two tasks may each talk to the other's pool.
    expect(has('message', ref(BILLS, 'Send'), at('Hear'))).toBe(true);
  });

  it('never pair a task the model shows no partner for, nor one process with itself', () => {
    const ends = new Set(all.flatMap((c) => [c.from, c.to]));
    for (const id of ['Quiet', 'Joined', 'F1']) expect(ends.has(at(id)), id).toBe(false);
    expect(has('message', at('Tell'), at('Hear'))).toBe(false);
    expect(has('call', at('Sub'), at('P_Verkauf'))).toBe(false);
  });

  it('leave what the stated ends get as it is, and the rules too', () => {
    const hints = (f: Fact) => f.kind === 'subprocess' || f.kind === 'message_flow';
    const without = {
      models: landscape.models.map((m) => ({ ...m, facts: m.facts.filter((f) => !hints(f)) })),
    };
    const inferred = new Set<string>([
      at('Sub'),
      at('Tell'),
      at('Hear'),
      at('Both'),
      ref(BILLS, 'Send'),
    ]);
    expect(all.filter((c) => !inferred.has(c.from) && !inferred.has(c.to))).toEqual(
      generateCandidates(without),
    );
    expect(runRules(landscape)).toEqual(runRules(without));
  });

  it('are few, whatever the landscape holds, and the same for any input order', () => {
    const many = project(
      sales,
      ...Array.from({ length: 40 }, (_, i) =>
        model(`x/p${i}`, { processes: [{ id: `P_${i}`, name: `Ablauf ${i} zu Mahnwesen` }] }),
      ),
    );
    const own = generateCandidates(many).filter((c) => c.from === at('Sub'));
    expect(own.filter((c) => c.basis === 'lexical')).toHaveLength(DEFAULT_LEXICAL_PER_ENDPOINT);
    expect(own.filter((c) => c.basis === 'compatible')).toHaveLength(
      DEFAULT_COMPATIBLE_PER_INFERRED,
    );
    expect(generateCandidates(shuffled(landscape))).toEqual(all);
  });
});

describe('the claims of the two models of a pair with an inferred end', () => {
  const around = candidatePass(landscape).around;
  const of = (modelKey: string, basis: string) =>
    (around.get(modelKey) ?? [])
      .filter((c) => c.basis === basis)
      .map((c) => `${c.type} ${c.from} ${c.to}`);

  it('both name a lexical one, so whichever is analysed last still judges it', () => {
    const pair = `call ${at('Sub')} finanzen/mahnwesen#P_Mahnwesen`;
    expect(of(SALES, 'lexical')).toContain(pair);
    expect(of('finanzen/mahnwesen', 'lexical')).toEqual([pair]);
    expect(of(BILLS, 'lexical')).toContain(`message ${at('Tell')} ${ref(BILLS, 'Start')}`);
  });

  it('leave a compatible one to the model with the end', () => {
    const theirs = of(SALES, 'compatible').filter((p) => p.includes(`${at('Sub')} ${BILLS}#`));
    expect(theirs).toHaveLength(1);
    expect(of(BILLS, 'compatible').filter((p) => p.includes(at('Sub')))).toEqual([]);
  });

  it('are what a run with that focus model gives', () => {
    for (const { modelKey } of landscape.models) {
      expect(generateCandidates(landscape, modelKey), modelKey).toEqual(around.get(modelKey) ?? []);
    }
  });

  it('name the best few at each of the partner’s ends, however many models hint at it', () => {
    const HUB = 'zentrale/eingang';
    const hub = model(HUB, {
      processes: [{ id: 'P_Eingang', name: 'Eingang' }],
      facts: [
        msgCatch('Bill', 'Rechnung eingegangen', { label: 'Rechnung eingegangen' }),
        task('Post', 'Rechnung melden'),
        flow('H1', { from: 'Pool', to: 'Post', fromPool: 'Filialen' }),
      ],
    });
    const branches = Array.from({ length: 30 }, (_, i) =>
      model(`filiale/f${String(i).padStart(2, '0')}`, {
        processes: [{ id: 'P', name: `Filiale ${i}` }],
        facts: [
          task('Tell', i === 29 ? 'Rechnung eingegangen' : 'Rechnung melden'),
          flow('B1', { from: 'Tell', to: 'Pool', toPool: 'Zentrale' }),
        ],
      }),
    );
    const all = project(hub, ...branches);
    const pass = candidatePass(all);
    const atBill = (pass.around.get(HUB) ?? []).filter((c) => c.to === ref(HUB, 'Bill'));
    const best = atBill.filter((c) => c.basis === 'lexical');
    expect(best).toHaveLength(DEFAULT_LEXICAL_PER_ENDPOINT);
    expect(best[0]?.from).toBe('filiale/f29#Tell');
    // The next ones are there to see, as for a call without a target: a branch analysed before the
    // hub came is asked no more.
    const more = atBill.filter((c) => c.basis === 'compatible');
    expect(best.length + more.length).toBe(branches.length);
    expect(more.every((c) => c.score <= (best.at(-1)?.score ?? 0))).toBe(true);
    // None of them is a pair the hub's agent has to judge.
    const owed = (pass.byFocus.get(HUB) ?? []).filter((c) => c.to === ref(HUB, 'Bill'));
    expect(owed).toHaveLength(DEFAULT_LEXICAL_PER_ENDPOINT);
    // Each branch still judges its own, and a run for the one model gives the same.
    for (const { modelKey } of branches) {
      const own = (pass.around.get(modelKey) ?? []).filter((c) => c.basis === 'lexical');
      expect(own.map((c) => c.to).sort(), modelKey).toEqual([ref(HUB, 'Bill'), ref(HUB, 'Post')]);
    }
    expect(generateCandidates(all, HUB)).toEqual(pass.around.get(HUB));
  });

  it('are another model’s to rank where it hints at its end of a stated one', () => {
    const hinted = hintedPairs(landscape);
    const call = { type: 'call', from: at('Sub'), to: 'finanzen/mahnwesen#P_Mahnwesen' };
    expect(hinted.has(call)).toBe(true);
    expect(hinted.others(call, 'finanzen/mahnwesen')).toBe(true);
    expect(hinted.others(call, SALES)).toBe(false);
    // Both hint: each ranks it for its own end. Neither does: no question.
    const both = { type: 'message', from: ref(BILLS, 'Send'), to: at('Hear') };
    expect(hinted.has(both)).toBe(true);
    expect([SALES, BILLS].map((key) => hinted.others(both, key))).toEqual([false, false]);
    const stated = { type: 'message', from: ref(BILLS, 'Out'), to: ref(BILLS, 'Start') };
    expect([hinted.has(stated), hinted.others(stated, BILLS)]).toEqual([false, false]);
  });

  it('share out their bounds over the stated ends first', () => {
    type Drawn = ReturnType<typeof task>;
    const names = <T>(n: number, of: (i: number) => T) =>
      Array.from({ length: n }, (_, i) => of(i));
    const throws = names(30, (i) => msgThrow(`T${i}`, `Ware ${i} da`, { label: `Ware ${i} da` }));
    const tasks = names(30, (i) => [
      task(`A${i}`, `Ware ${i} melden`),
      flow(`F${i}`, { from: `A${i}`, to: 'Pool', toPool: 'Lager' }),
    ]).flat();
    const partner = model('lager/ware', {
      processes: [{ id: 'P_Ware', name: 'Ware' }],
      facts: names(30, (i) => msgCatch(`C${i}`, `Ware ${i}`, { label: `Ware ${i} melden` })),
    });
    const named = (facts: Drawn[]) => {
      const all = project(
        model(SALES, { processes: [{ id: 'P', name: 'Verkauf' }], facts }),
        partner,
      );
      const own = generateCandidates(all, SALES).filter((c) => c.basis !== 'compatible');
      const quota = claimPairQuota(
        claimPairItems(own, []),
        SALES,
        () => ({ bytes: 1, adds: [] }),
        { pairs: 120, bytes: 1_000_000 },
        claimPairTier(hintedPairs(all)),
      );
      return quota.within.map((p) => `${p.from} ${p.to}`);
    };
    const stated = named(throws);
    expect(stated).toHaveLength(120);
    expect(named([...throws, ...tasks])).toEqual(stated);
    expect(named(tasks)).toHaveLength(120);
  });
});

describe('the assessment of a link the models only hint at', () => {
  const assess = createPairAssessor(landscape);
  const MAHNWESEN = 'finanzen/mahnwesen#P_Mahnwesen' as Ref;

  it('says so for an inferred end and for a call without a target', () => {
    for (const [type, from, to, hinted] of [
      ['call', at('Sub'), MAHNWESEN, true],
      ['call', at('Open'), MAHNWESEN, true],
      ['message', at('Tell'), ref(BILLS, 'Start'), true],
      ['message', ref(BILLS, 'Out'), at('Hear'), true],
      ['message', ref(BILLS, 'Send'), at('Hear'), true],
    ] as const) {
      expect(assess({ type, from, to }), `${from} ${to}`).toMatchObject({ ok: true, hinted });
    }
    // A subprocess's name is no call target, so the model's file name makes no key match of it.
    expect(assess({ type: 'call', from: at('Sub'), to: MAHNWESEN })).toMatchObject({
      tier: 'lexical',
    });
  });

  it('says no for a target the model names, resolved or not, or computes', () => {
    const calls = createPairAssessor(
      project(
        model(SALES, {
          processes: [{ id: 'P_Verkauf', name: 'Verkauf' }],
          facts: [
            call('Known', 'P_Mahnwesen', { label: 'Mahnen' }),
            call('Unknown', 'P_Mahnung', { label: 'Mahnen' }),
            call('Dynamic', '${ziel}', { label: 'Mahnen', attrs: { dynamic: true } }),
          ],
        }),
        dunning,
      ),
    );
    for (const id of ['Known', 'Unknown', 'Dynamic'])
      expect(calls({ type: 'call', from: at(id), to: MAHNWESEN }), id).toMatchObject({
        ok: true,
        hinted: false,
      });
  });

  it('refuses the side a task does not take, and a task that talks to no pool', () => {
    const mismatch = { ok: false, reason: 'type-mismatch' };
    expect(assess({ type: 'message', from: at('Hear'), to: ref(BILLS, 'Start') })).toEqual(
      mismatch,
    );
    expect(assess({ type: 'message', from: at('Quiet'), to: ref(BILLS, 'Start') })).toEqual(
      mismatch,
    );
    expect(assess({ type: 'message', from: at('Sub'), to: ref(BILLS, 'Start') })).toEqual(mismatch);
    expect(assess({ type: 'trigger', from: at('Sub'), to: 'finanzen/mahnwesen#Start' })).toEqual(
      mismatch,
    );
  });
});
