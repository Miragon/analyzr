// Seeded small processes as people draw them, for the property test of the drawing
// (spec-layout.test.ts): 1–3 pools of 3–14 nodes in up to 3 lanes, put together from sequences,
// branches that join again, branches that end, loops back and a few extra flows across them, with
// data stores and message flows between the pools and to a black-box pool; names with the long
// compound words of German process models. Synthetic only; spec-fuzz.ts covers hostile texts and
// ids. Imports nothing from vitest, so a plain Node script can use it.
import { mulberry32, type FuzzSpec } from './spec-fuzz.ts';

const TASKS = [
  'Auftrag prüfen',
  'Rückfrage stellen',
  'Auftragsbestätigung versenden',
  'Kreditwürdigkeitsprüfung',
  'Rücksendung annehmen',
  'Wareneingangskontrolle durchführen',
  'Rechnung schreiben',
  'IT',
  'Bestellanforderungsgenehmigung einholen',
  'Ware ein- und auslagern',
];
const EVENTS = [
  'Auftrag eingegangen',
  'Rücksendung erfasst',
  'Auftrag zurückgestellt',
  'Reklamationsbearbeitung abgeschlossen',
  'Ende',
];
const QUESTIONS = ['Vollständig?', 'Kreditwürdigkeit ausreichend?', 'Betrag über 10.000 €?', 'ok?'];
const ANSWERS = ['ja', 'nein', 'unklar', 'Zahlungseingangsbestätigung liegt vor'];
const STORES = ['CRM', 'ERP', 'Warenwirtschaftssystem', 'Lagerverwaltung WMS'];
const MESSAGES = ['Auftrag', 'Auftragsbestätigung', 'Rückfrage', 'Rechnung und Lieferschein'];
const LANES = ['Innendienst', 'Debitorenbuchhaltung', 'Lager'];

/** Builds one small process model; the same seed gives the same model. */
export function smallSpec(seed: number): FuzzSpec {
  const rnd = mulberry32(seed * 104_729 + 5);
  const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
  const chance = (p: number): boolean => rnd() < p;
  const pick = <T>(items: readonly T[]): T => {
    const item = items[int(0, items.length - 1)];
    if (item === undefined) throw new Error('empty pick');
    return item;
  };
  let count = 0;
  const senders: { source: string; pool: string }[] = [];

  const processes = Array.from({ length: int(1, 3) }, (_, pi) => {
    const lanes = LANES.slice(0, chance(0.6) ? int(2, 3) : 0).map((name, i) => ({
      source: `p${pi}l${i}`,
      name,
    }));
    const stores = STORES.slice(0, chance(0.4) ? int(1, 3) : 0).map((name, i) => ({
      source: `p${pi}d${i}`,
      name,
    }));
    const nodes: Record<string, unknown>[] = [];
    const flows: Record<string, unknown>[] = [];
    const pairs = new Set<string>();
    const add = (type: string, name: string): string => {
      const source = `n${String(count++).padStart(3, '0')}`;
      const node: Record<string, unknown> = { source, type, name };
      if (type === 'task') node['kind'] = 'none';
      if (type === 'gateway') node['kind'] = pick(['exclusive', 'parallel']);
      if (type === 'start' || type === 'end') node['trigger'] = 'none';
      if (lanes.length > 0) node['lane'] = pick(lanes).source;
      if (type === 'task' && stores.length > 0) {
        if (chance(0.3)) node['reads'] = [pick(stores).source];
        if (chance(0.3)) node['writes'] = [pick(stores).source];
      }
      nodes.push(node);
      if (type !== 'gateway') senders.push({ source, pool: `p${pi}` });
      return source;
    };
    const flow = (from: string, to: string, name?: string): void => {
      if (from === to || pairs.has(`${from}|${to}`)) return;
      pairs.add(`${from}|${to}`);
      flows.push({ from, to, ...(name === undefined ? {} : { name }) });
    };
    /** Draws a piece of the process after `from`, at most `depth` branches deep; its last node. */
    const block = (from: string, depth: number, name?: string): string => {
      const kind = depth > 0 && nodes.length < 14 ? rnd() : 1;
      if (kind < 0.35) {
        const split = add('gateway', pick(QUESTIONS));
        flow(from, split, name);
        const ends = Array.from({ length: int(2, 3) }, () =>
          block(split, depth - 1, pick(ANSWERS)),
        );
        if (chance(0.3)) flow(ends[0] ?? split, add('end', pick(EVENTS)));
        const join = chance(0.6) ? add('gateway', '') : add('task', pick(TASKS));
        for (const end of ends) flow(end, join);
        if (chance(0.3)) flow(split, join, pick(ANSWERS));
        return join;
      }
      const task = add('task', pick(TASKS));
      flow(from, task, name);
      if (kind < 0.6) {
        const check = add('gateway', pick(QUESTIONS));
        flow(task, check);
        flow(check, task, pick(ANSWERS));
        return check;
      }
      return task;
    };
    let last = add('start', pick(EVENTS));
    const start = last;
    for (let k = int(1, 4); k > 0; k--) last = block(last, 2);
    flow(last, add('end', pick(EVENTS)));
    const inner = nodes.filter((n) => n['type'] !== 'start' && n['type'] !== 'end');
    for (let k = int(0, 2); k > 0; k--) {
      const a = pick(inner)['source'] as string;
      const b = pick(inner)['source'] as string;
      if (a !== start) flow(a, b, chance(0.5) ? pick(ANSWERS) : undefined);
    }
    return {
      source: `p${pi}`,
      name: `Prozess ${pi + 1}`,
      ...(lanes.length > 0 ? { lanes } : {}),
      ...(stores.length > 0 ? { dataStores: stores } : {}),
      nodes,
      flows,
    };
  });

  const participants = chance(0.6) ? [{ source: 'kunde', name: 'Kunde' }] : [];
  const ends = [...senders, ...participants.map((p) => ({ source: p.source, pool: p.source }))];
  const messageFlows: Record<string, unknown>[] = [];
  const used = new Set<string>();
  if (processes.length + participants.length > 1) {
    for (let k = int(1, 5); k > 0; k--) {
      const a = pick(ends);
      const b = participants.length > 0 && chance(0.5) ? pick(ends.slice(-1)) : pick(ends);
      const [from, to] = chance(0.5) ? [a, b] : [b, a];
      if (from.pool === to.pool || used.has(`${from.source}|${to.source}`)) continue;
      used.add(`${from.source}|${to.source}`);
      messageFlows.push({ from: from.source, to: to.source, name: pick(MESSAGES) });
    }
  }
  return {
    seed,
    origin: 'converter',
    value: {
      format: 'analyzr-spec/1',
      source: { externalPath: `Klein/Modell ${seed}` },
      ...(participants.length > 0 ? { participants } : {}),
      processes,
      ...(messageFlows.length > 0 ? { messageFlows } : {}),
    },
  };
}
