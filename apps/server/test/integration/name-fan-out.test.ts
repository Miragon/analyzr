/**
 * The bound on pairs by a shared name end to end (owner decision 35, „Grenze
 * je Name, dann Befund“) with the real libraries and a real PostgreSQL:
 * - a model whose 2,000 throws and 2,000 catches share one message name
 *   (4,000,000 pairs before the bound, which ran the server out of memory)
 *   is stored within 20 s of CPU time (about 1 s on an idle machine; the
 *   smaller of the wall time and this process's CPU time, its parse pool's
 *   threads included, as decision 37 asks) and in bounded memory, without a
 *   single relation row,
 *   and the rule tier reports the name as one `name-fan-out` finding;
 * - a name that crosses the bound upwards (100 → 110 pairs) gets its rule
 *   proposals withdrawn like a vanished pair: the undecided ones become
 *   `obsolete`, human decisions (accept, reject, hold) stay, no row is
 *   deleted or added, and none of its ends is dangling or unmatched; back
 *   below the bound (110 → 100), the rule tier proposes the same pairs
 *   again: the obsolete rows become `proposed`, the decided ones keep their
 *   status, and the finding is gone. A `name-fan-out` finding raises no open
 *   question;
 * - an answer lists at most 100 refs of a finding and counts them all
 *   („Kappen mit Anzahl“, review of 2026-12-08): the findings and the
 *   landscape list the first 100 of the 4,000 ends with `refCount` 4,000,
 *   while the stored finding keeps every end; the dry run of a model with
 *   one more end of the name resolves that finding and adds one that lists
 *   the new model's end first;
 * - an answer about one model lists that model's refs first (third review
 *   of 2026-12-08): next to a model with 300 throws and 300 catches of one
 *   name, a model with one throw of it finds its end in the finding its
 *   PUT's and its import's dry run add (an import of two such files both
 *   ends), in `GET …/findings?modelKey=` and in the finding its deletion
 *   resolves, and never in the one resolved by its arrival; the first 100 of
 *   the 601 ends in order are all the other model's. `GET
 *   …/findings?modelKey=` of the model with 600 ends lists all 600 (owner
 *   decision of 2026-12-09: the model view marks each), and a model whose
 *   key is a prefix of that model's (`h/host` of `h/hostile`) has none of
 *   its findings;
 * - at the overall bound („Größte Namen zuerst“, 2026-12-08), 100 names of
 *   100 pairs (exactly 10,000) and one model with one pair of a new name:
 *   only the first of the largest names gives way, its 100 undecided
 *   proposals turn obsolete and an accepted one stays; without the pair
 *   they are proposed again. Each crossing writes about 100 events, where
 *   the earlier rule (the bound per name lowered for the landscape) turned
 *   all 10,000 obsolete and wrote 10,003.
 */
import {
  MAX_FINDING_REFS,
  type Finding,
  type FindingList,
  type ImportImpact,
  type ImportResult,
  type Landscape,
  type ModelPage,
  type OpenQuestionPage,
  type PutModelDryRunResult,
  type Relation,
  type RelationPage,
} from '@analyzr/contracts';
import { KEY_PAIRS_PER_NAME } from '@analyzr/relations';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { libraryAnalysis } from '../../src/analysis.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';

let database: TestDatabase;
let t: TestApp;

beforeAll(async () => {
  database = await createTestDatabase();
  t = startTestApp(database, { analysis: libraryAnalysis });
});

afterAll(async () => {
  await database.drop();
});

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await t.asOwner(path, init);
  const text = await res.text();
  if (!res.ok) throw new Error(`${path}: ${res.status} ${text.slice(0, 400)}`);
  return JSON.parse(text) as T;
}

/**
 * The rule tier's findings of an answer, without `claim-bound` (owner decision 36): the
 * candidates of a name above the bound are still pairs to judge, and a fan-out has more of
 * them than a claim names, so its model gets a `claim-bound` too.
 */
const ruleFindings = (items: readonly Finding[]): Finding[] =>
  items.filter((f) => f.kind !== 'claim-bound');

const DEFINITIONS =
  '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" ' +
  'targetNamespace="http://example.org/bpmn" id="Defs_Fan">';

/** `count` message events of one kind, all with the message „Bestellung“. */
function events(element: 'intermediateThrowEvent' | 'startEvent', prefix: string, count: number) {
  return Array.from(
    { length: count },
    (_, i) =>
      `    <bpmn:${element} id="${prefix}_${i}"><bpmn:messageEventDefinition messageRef="Message_Bestellung" /></bpmn:${element}>`,
  ).join('\n');
}

/** One process throwing „Bestellung“ `throws` times, one catching it `catches` times. */
function fanModel(throws: number, catches: number): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
${DEFINITIONS}
  <bpmn:message id="Message_Bestellung" name="Bestellung" />
  <bpmn:process id="Process_Send" isExecutable="false">
${events('intermediateThrowEvent', 'Throw', throws)}
  </bpmn:process>
  <bpmn:process id="Process_Receive" isExecutable="false">
${events('startEvent', 'Catch', catches)}
  </bpmn:process>
</bpmn:definitions>
`;
}

/** A model with one process and the given message events. */
function single(processId: string, body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
${DEFINITIONS}
  <bpmn:message id="Message_Bestellung" name="Bestellung" />
  <bpmn:process id="${processId}" isExecutable="false">
${body}
  </bpmn:process>
</bpmn:definitions>
`;
}

/**
 * A stopwatch for work that leaves this thread (the parse pool's workers, PostgreSQL): on
 * reading, the smaller of the wall time and the CPU time this process spent since it started
 * (ms), as `tools/integrate/test/support.ts`'s `stopwatch` (docs/DEVELOPMENT.md, Tests, "Timing
 * assertions survive a loaded machine"). A loaded machine adds its waits for a core to the wall
 * time and not to the CPU time; the workers' parse counts in the CPU time and not in this
 * thread's.
 */
function stopwatch(): () => number {
  const wall = performance.now();
  const cpu = process.cpuUsage();
  return () => {
    const used = process.cpuUsage(cpu);
    return Math.min(performance.now() - wall, (used.user + used.system) / 1000);
  };
}

async function count(table: string, projectId: string): Promise<number> {
  const rows = await database.db.execute<{ n: number }>(
    sql.raw(`SELECT count(*)::int AS n FROM ${table} WHERE project_id = '${projectId}'`),
  );
  return rows.rows[0]?.n ?? -1;
}

describe('a message name shared by 2,000 throws and 2,000 catches', () => {
  it('is stored quickly, in bounded memory, as one finding and no relation', async () => {
    const project = await t.createProject('fan-out');
    const xml = fanModel(2000, 2000);
    const rssBefore = process.resourceUsage().maxRSS;
    const read = stopwatch();
    const res = await t.putModel('fan-out', 'fan/bestellung', xml);
    const ms = read();
    const grownMiB = (process.resourceUsage().maxRSS - rssBefore) / 1024;
    expect(res.status, (await res.clone().text()).slice(0, 400)).toBe(201);
    console.info(
      `fan-out 2,000 × 2,000: PUT ${Math.round(ms)} ms of CPU time, max RSS +${Math.round(grownMiB)} MiB`,
    );
    // Without the bound: 4,000,000 relations in memory and one INSERT each, which ran the
    // test worker out of heap. One try: the budget is about twenty times the idle time.
    expect(ms).toBeLessThan(20_000);
    expect(grownMiB).toBeLessThan(512);

    expect(await count('relation', project.id)).toBe(0);
    expect(await count('relation_assertion', project.id)).toBe(0);
    expect(await count('event', project.id)).toBeLessThan(10);
    const findings = await json<FindingList>('/api/v1/projects/fan-out/findings');
    // Its 4,000,000 candidates of the name are more pairs than a claim names (decision 36).
    expect(findings.items.map((f) => f.kind)).toEqual(['name-fan-out', 'claim-bound']);
    const [finding] = findings.items;
    expect(finding?.refs).toHaveLength(MAX_FINDING_REFS);
    expect(finding?.refCount).toBe(4000);
    expect(finding?.detail).toBe(
      'Nachricht „Bestellung“ wird von 2.000 Elementen geworfen und von 2.000 Elementen in ' +
        'anderen Prozessen gefangen; das sind 4.000.000 mögliche Paare. Die Regeln schlagen je ' +
        'Name höchstens 100 Paare vor, für diesen Namen darum keines; welche zusammengehören, ' +
        'entscheidet ein Mensch.',
    );
  }, 120_000);

  it('is listed with its first 100 ends and their number, and stored with all of them', async () => {
    const rows = await database.db.execute<{ refs: string[] }>(
      sql`SELECT f.refs FROM finding f JOIN project p ON p.id = f.project_id WHERE p.key = 'fan-out'`,
    );
    const stored = rows.rows.map((r) => r.refs);
    expect(stored.map((refs) => refs.length)).toEqual([4000]);
    const all = stored[0] ?? [];
    // The first 100 in the finding's order (UTF-16 code units: Catch_0, Catch_1, Catch_10, …).
    const listed = {
      kind: 'name-fan-out',
      refs: all.slice(0, MAX_FINDING_REFS),
      refCount: 4000,
    };
    expect(all.slice(0, 3)).toEqual([
      'fan/bestellung#Catch_0',
      'fan/bestellung#Catch_1',
      'fan/bestellung#Catch_10',
    ]);
    const shape = (f: Finding | undefined) => ({
      kind: f?.kind,
      refs: f?.refs,
      refCount: f?.refCount,
    });
    const findings = await json<FindingList>('/api/v1/projects/fan-out/findings');
    expect(ruleFindings(findings.items).map(shape)).toEqual([listed]);
    const landscape = await json<Landscape>('/api/v1/projects/fan-out/landscape');
    expect(ruleFindings(landscape.findings).map(shape)).toEqual([listed]);

    // A model with one more throw of the name resolves the finding and adds one of 4,001 ends.
    const res = await t.asOwner(
      `/api/v1/projects/fan-out/models/by-key/${encodeURIComponent('fan/noch-einer')}?dryRun=true`,
      {
        method: 'PUT',
        headers: { 'content-type': 'application/xml' },
        body: single('Process_More', events('intermediateThrowEvent', 'More', 1)),
      },
    );
    const text = await res.text();
    expect(res.status, text.slice(0, 400)).toBe(200);
    const { impact } = JSON.parse(text) as PutModelDryRunResult;
    expect(impact.findingsResolved.count).toBe(1);
    expect(impact.findingsResolved.items.map(shape)).toEqual([listed]);
    expect(impact.findingsAdded.count).toBe(1);
    // The dry run is about fan/noch-einer: its one end first, then the first 99 of the others.
    expect(impact.findingsAdded.items.map(shape)).toEqual([
      {
        kind: 'name-fan-out',
        refs: ['fan/noch-einer#More_0', ...all.slice(0, MAX_FINDING_REFS - 1)],
        refCount: 4001,
      },
    ]);
    // Without the cap the dry run carried all 8,001 refs, the findings and the landscape 4,000.
    expect(text.length).toBeLessThan(20_000);
  }, 60_000);
});

describe('a model with one end of a name that another model has 600 of', () => {
  const P = 'own-refs';
  const HOSTILE = 'h/hostile';
  const VICTIM = 'z/victim';
  const OWN = `${VICTIM}#V_0`;
  const victim = single('Process_Victim', events('intermediateThrowEvent', 'V', 1));
  /** All 600 ends of the other model, in order (UTF-16 code units). */
  let hostileAll: string[];
  /** The first 100 of them. */
  let hostileFirst: string[];

  const shape = (f: Finding | undefined) => ({
    kind: f?.kind,
    refs: f?.refs,
    refCount: f?.refCount,
  });
  const ownFirst = (refCount: number) => ({
    kind: 'name-fan-out',
    refs: [OWN, ...hostileFirst.slice(0, MAX_FINDING_REFS - 1)],
    refCount,
  });
  const othersOnly = (refCount: number) => ({
    kind: 'name-fan-out',
    refs: hostileFirst,
    refCount,
  });

  beforeAll(async () => {
    await t.createProject(P);
    const res = await t.putModel(P, HOSTILE, fanModel(300, 300));
    expect(res.status, (await res.clone().text()).slice(0, 400)).toBe(201);
    const rows = await database.db.execute<{ refs: string[] }>(
      sql`SELECT f.refs FROM finding f JOIN project p ON p.id = f.project_id WHERE p.key = ${P}`,
    );
    const [stored] = rows.rows.map((r) => r.refs);
    expect(stored).toHaveLength(600);
    hostileAll = stored ?? [];
    hostileFirst = hostileAll.slice(0, MAX_FINDING_REFS);
    expect(hostileFirst.every((ref) => ref.startsWith(`${HOSTILE}#`))).toBe(true);
  });

  it('finds its end in the finding its dry runs add, not in the one they resolve', async () => {
    const res = await t.asOwner(
      `/api/v1/projects/${P}/models/by-key/${encodeURIComponent(VICTIM)}?dryRun=true`,
      { method: 'PUT', headers: { 'content-type': 'application/xml' }, body: victim },
    );
    const text = await res.text();
    expect(res.status, text.slice(0, 400)).toBe(200);
    const put = (JSON.parse(text) as PutModelDryRunResult).impact;
    expect(put.findingsAdded.items.map(shape)).toEqual([ownFirst(601)]);
    expect(put.findingsResolved.items.map(shape)).toEqual([othersOnly(600)]);

    const form = new FormData();
    form.append('files', new Blob([victim]), `${VICTIM}.bpmn`);
    const imported = await json<ImportResult>(`/api/v1/projects/${P}/imports?dryRun=true`, {
      method: 'POST',
      body: form,
    });
    expect(imported.impact?.findingsAdded.items.map(shape)).toEqual([ownFirst(601)]);
    expect(imported.impact?.findingsResolved.items.map(shape)).toEqual([othersOnly(600)]);

    // An import of two such files lists the ends of both first, each after the 600 in order.
    const two = new FormData();
    two.append('files', new Blob([victim]), `${VICTIM}.bpmn`);
    two.append(
      'files',
      new Blob([single('Process_Zweit', events('intermediateThrowEvent', 'W', 1))]),
      'z/zweit.bpmn',
    );
    const both = await json<ImportResult>(`/api/v1/projects/${P}/imports?dryRun=true`, {
      method: 'POST',
      body: two,
    });
    expect(both.impact?.findingsAdded.items.map(shape)).toEqual([
      {
        kind: 'name-fan-out',
        refs: [OWN, 'z/zweit#W_0', ...hostileFirst.slice(0, MAX_FINDING_REFS - 2)],
        refCount: 602,
      },
    ]);
    expect(both.impact?.findingsResolved.items.map(shape)).toEqual([othersOnly(600)]);
  });

  it('lists its end first in its findings, and its deletion resolves the finding with it', async () => {
    const res = await t.putModel(P, VICTIM, victim);
    expect(res.status, (await res.clone().text()).slice(0, 400)).toBe(201);
    // The project's findings and the landscape keep the finding's order: the first 100 of 601.
    const findings = await json<FindingList>(`/api/v1/projects/${P}/findings`);
    expect(ruleFindings(findings.items).map(shape)).toEqual([othersOnly(601)]);
    const landscape = await json<Landscape>(`/api/v1/projects/${P}/landscape`);
    expect(ruleFindings(landscape.findings).map(shape)).toEqual([othersOnly(601)]);
    // The model view's findings: the model's refs first.
    const own = await json<FindingList>(
      `/api/v1/projects/${P}/findings?modelKey=${encodeURIComponent(VICTIM)}`,
    );
    expect(ruleFindings(own.items).map(shape)).toEqual([ownFirst(601)]);
    // The model of 600 ends: every one of them (owner decision of 2026-12-09), none of
    // z/victim's, the count of all; the first 100 left the model view's marks on 100 of 600.
    const hostile = await json<FindingList>(
      `/api/v1/projects/${P}/findings?modelKey=${encodeURIComponent(HOSTILE)}`,
    );
    expect(ruleFindings(hostile.items).map(shape)).toEqual([
      { kind: 'name-fan-out', refs: hostileAll, refCount: 601 },
    ]);
    // Only findings with a ref in the model, also for a key that is a prefix of another.
    expect(
      (await json<FindingList>(`/api/v1/projects/${P}/findings?modelKey=a%2Fnone`)).items,
    ).toEqual([]);
    const host = await t.putModel(P, 'h/host', single('Process_Host', '    <bpmn:task id="T" />'));
    expect(host.status, (await host.clone().text()).slice(0, 400)).toBe(201);
    expect(
      (await json<FindingList>(`/api/v1/projects/${P}/findings?modelKey=h%2Fhost`)).items,
    ).toEqual([]);

    const models = await json<ModelPage>(`/api/v1/projects/${P}/models`);
    const victimId = models.items.find((m) => m.key === VICTIM)?.id;
    if (!victimId) throw new Error(`${VICTIM} missing`);
    const impact = await json<ImportImpact>(
      `/api/v1/projects/${P}/models/${victimId}/deletion-impact`,
    );
    expect(impact.findingsResolved.items.map(shape)).toEqual([ownFirst(601)]);
    expect(impact.findingsAdded.items.map(shape)).toEqual([othersOnly(600)]);
  });
});

describe('a message name crossing the bound', () => {
  const P = 'crossing';
  const SEND = 'vertrieb/bestellung';
  const RECEIVE = 'lager/bestellung';
  let projectId: string;
  let ids: string[];

  const send = single('Process_Send', events('intermediateThrowEvent', 'Throw', 10));
  const receive = (catches: number) =>
    single('Process_Receive', events('startEvent', 'Catch', catches));

  const listed = async (query: string): Promise<Relation[]> =>
    (await json<RelationPage>(`/api/v1/projects/${P}/relations?limit=200${query}`)).items;
  const all = async (): Promise<Relation[]> =>
    [...(await listed('')), ...(await listed('&status=obsolete'))].sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );
  const statuses = (relations: Relation[]) => {
    const out: Record<string, number> = {};
    for (const r of relations) out[r.status] = (out[r.status] ?? 0) + 1;
    return out;
  };
  const findingKinds = async () =>
    (await json<FindingList>(`/api/v1/projects/${P}/findings`)).items.map((f) => f.kind);

  async function put(key: string, xml: string, status = 200) {
    const res = await t.putModel(P, key, xml);
    expect(res.status, (await res.clone().text()).slice(0, 400)).toBe(status);
  }

  async function decide(relation: Relation, body: Record<string, unknown>) {
    await json(`/api/v1/projects/${P}/relations/${relation.id}/decision`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...body, version: relation.version }),
    });
  }

  beforeAll(async () => {
    projectId = (await t.createProject(P)).id;
    await put(SEND, send, 201);
    await put(RECEIVE, receive(10), 201);
    const relations = await all();
    expect(relations).toHaveLength(100);
    expect(statuses(relations)).toEqual({ proposed: 100 });
    ids = relations.map((r) => r.id);
    const [accepted, rejected, held] = relations;
    if (!accepted || !rejected || !held) throw new Error('three relations to decide');
    await decide(accepted, { verdict: 'accept' });
    await decide(rejected, { verdict: 'reject', reason: 'Andere Bestellung.' });
    await decide(held, { verdict: 'hold', note: 'Fachbereich fragen.' });
    expect(await findingKinds()).toEqual([]);
  });

  it('withdraws the rule proposals above it: undecided ones obsolete, decisions kept', async () => {
    await put(RECEIVE, receive(11));
    const relations = await all();
    expect(relations.map((r) => r.id)).toEqual(ids);
    expect(statuses(relations)).toEqual({ accepted: 1, rejected: 1, held: 1, obsolete: 97 });
    expect(await count('relation', projectId)).toBe(100);
    const findings = (await json<FindingList>(`/api/v1/projects/${P}/findings`)).items;
    expect(findings.map((f) => f.kind)).toEqual(['name-fan-out']);
    expect(findings[0]?.refs).toHaveLength(21);
    expect(findings[0]?.detail).toContain('das sind 110 mögliche Paare.');
    const questions = await json<OpenQuestionPage>(
      `/api/v1/projects/${P}/open-questions?limit=200`,
    );
    expect(questions.items.map((q) => q.kind)).not.toContain('message-partner-missing');
    expect(JSON.stringify(questions)).not.toContain('name-fan-out');
  });

  it('proposes the same pairs again below it: obsolete ones proposed, decisions kept', async () => {
    await put(RECEIVE, receive(10));
    const relations = await all();
    expect(relations.map((r) => r.id)).toEqual(ids);
    expect(statuses(relations)).toEqual({ accepted: 1, rejected: 1, held: 1, proposed: 97 });
    expect(await count('relation', projectId)).toBe(100);
    expect(await findingKinds()).toEqual([]);
  });
});

describe('the overall bound crossed by one pair', () => {
  const P = 'landscape-bound';
  let projectId: string;

  /** `names` message names of 10 throws (one process) and 10 catches (another) each. */
  function namesModel(names: number): string {
    const ids = Array.from({ length: names }, (_, i) => String(i).padStart(3, '0'));
    const event = (element: string, id: string, n: string) =>
      `    <bpmn:${element} id="${id}"><bpmn:messageEventDefinition messageRef="M_${n}" /></bpmn:${element}>`;
    return `<?xml version="1.0" encoding="UTF-8"?>
${DEFINITIONS}
${ids.map((n) => `  <bpmn:message id="M_${n}" name="N${n}" />`).join('\n')}
  <bpmn:process id="Process_Names_Send" isExecutable="false">
${ids.flatMap((n) => Array.from({ length: 10 }, (_, j) => event('intermediateThrowEvent', `T_${n}_${j}`, n))).join('\n')}
  </bpmn:process>
  <bpmn:process id="Process_Names_Receive" isExecutable="false">
${ids.flatMap((n) => Array.from({ length: 10 }, (_, j) => event('startEvent', `C_${n}_${j}`, n))).join('\n')}
  </bpmn:process>
</bpmn:definitions>
`;
  }

  /** One throw of „Klein“ in one process and, with `pair`, one catch in another. */
  function smallModel(pair: boolean): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
${DEFINITIONS}
  <bpmn:message id="M_Klein" name="Klein" />
  <bpmn:process id="Process_Klein_Send" isExecutable="false">
    <bpmn:intermediateThrowEvent id="T_Klein"><bpmn:messageEventDefinition messageRef="M_Klein" /></bpmn:intermediateThrowEvent>
  </bpmn:process>
  <bpmn:process id="Process_Klein_Receive" isExecutable="false">
${pair ? '    <bpmn:startEvent id="C_Klein"><bpmn:messageEventDefinition messageRef="M_Klein" /></bpmn:startEvent>' : '    <bpmn:task id="Task_Klein" />'}
  </bpmn:process>
</bpmn:definitions>
`;
  }

  const statuses = async () => {
    const rows = await database.db.execute<{ status: string; n: number }>(
      sql`SELECT status, count(*)::int AS n FROM relation WHERE project_id = ${projectId} GROUP BY status ORDER BY status`,
    );
    return Object.fromEntries(rows.rows.map((r) => [r.status, r.n]));
  };
  const events = () => count('event', projectId);

  /** A PUT, its wall time logged; returns the events it wrote. */
  async function put(key: string, xml: string, status: number): Promise<number> {
    const before = await events();
    const started = performance.now();
    const res = await t.putModel(P, key, xml);
    expect(res.status, (await res.clone().text()).slice(0, 400)).toBe(status);
    const written = (await events()) - before;
    console.info(
      `landscape bound: PUT ${key} ${Math.round(performance.now() - started)} ms, ${written} events`,
    );
    return written;
  }

  it('costs one name per crossing, never the landscape, in about 100 events each', async () => {
    projectId = (await t.createProject(P)).id;
    expect(await put('n/names', namesModel(100), 201)).toBeGreaterThan(10_000);
    expect(await statuses()).toEqual({ proposed: 10_000 });

    // Accept one pair of „N000“, the name that gives way below.
    const [first] = (
      await database.db.execute<{ id: string; version: number }>(
        sql`SELECT id, version FROM relation WHERE project_id = ${projectId}
            AND from_ref = 'n/names#T_000_0' ORDER BY to_ref LIMIT 1`,
      )
    ).rows;
    if (!first) throw new Error('a relation of N000');
    await json(`/api/v1/projects/${P}/relations/${first.id}/decision`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ verdict: 'accept', version: first.version }),
    });

    // 10,001 pairs: N000 gives way (the first of the largest names by key).
    const bound = 2 * KEY_PAIRS_PER_NAME + 10;
    expect(await put('k/klein', smallModel(true), 201)).toBeLessThan(bound);
    expect(await statuses()).toEqual({ accepted: 1, obsolete: 99, proposed: 9_901 });
    const findings = ruleFindings(
      (await json<FindingList>(`/api/v1/projects/${P}/findings`)).items,
    );
    expect(findings.map((f) => f.kind)).toEqual(['name-fan-out']);
    expect(findings[0]?.refs).toHaveLength(20);
    expect(findings[0]?.refs[0]).toBe('n/names#C_000_0');
    expect(findings[0]?.detail).toContain(
      'Mit allen Namen hätte die Landschaft mehr als 10.000 solcher Paare; darum schlagen die ' +
        'Regeln für die Namen mit den meisten Paaren keine vor, für diesen Namen auch nicht;',
    );
    expect(await put('k/klein', smallModel(true), 200)).toBe(0);

    // The pair removed: N000's proposals come back, the acceptance stayed.
    expect(await put('k/klein', smallModel(false), 200)).toBeLessThan(bound);
    expect(await statuses()).toEqual({ accepted: 1, obsolete: 1, proposed: 9_999 });
    expect(
      ruleFindings((await json<FindingList>(`/api/v1/projects/${P}/findings`)).items).map(
        (f) => f.kind,
      ),
    ).toEqual(['dangling-throw']);

    // Two more crossings: each again about one name's events.
    expect(await put('k/klein', smallModel(true), 200)).toBeLessThan(bound);
    expect(await put('k/klein', smallModel(false), 200)).toBeLessThan(bound);
    expect(await statuses()).toEqual({ accepted: 1, obsolete: 1, proposed: 9_999 });
  }, 300_000);
});
