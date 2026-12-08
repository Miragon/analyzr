/**
 * The bound on pairs by a shared name end to end (owner decision 35, „Grenze
 * je Name, dann Befund“) with the real libraries and a real PostgreSQL:
 * - a model whose 2,000 throws and 2,000 catches share one message name
 *   (4,000,000 pairs before the bound, which ran the server out of memory)
 *   is stored quickly and in bounded memory, without a single relation row,
 *   and the rule tier reports the name as one `name-fan-out` finding;
 * - a name that crosses the bound upwards (100 → 110 pairs) gets its rule
 *   proposals withdrawn like a vanished pair: the undecided ones become
 *   `obsolete`, human decisions (accept, reject, hold) stay, no row is
 *   deleted or added, and none of its ends is dangling or unmatched; back
 *   below the bound (110 → 100), the rule tier proposes the same pairs
 *   again: the obsolete rows become `proposed`, the decided ones keep their
 *   status, and the finding is gone. A `name-fan-out` finding raises no open
 *   question.
 */
import type { FindingList, OpenQuestionPage, Relation, RelationPage } from '@analyzr/contracts';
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
    const started = performance.now();
    const res = await t.putModel('fan-out', 'fan/bestellung', xml);
    const ms = performance.now() - started;
    const grownMiB = (process.resourceUsage().maxRSS - rssBefore) / 1024;
    expect(res.status, (await res.clone().text()).slice(0, 400)).toBe(201);
    console.info(
      `fan-out 2,000 × 2,000: PUT ${Math.round(ms)} ms, max RSS +${Math.round(grownMiB)} MiB`,
    );
    // Without the bound: 4,000,000 relations in memory and one INSERT each.
    expect(ms).toBeLessThan(20_000);
    expect(grownMiB).toBeLessThan(512);

    expect(await count('relation', project.id)).toBe(0);
    expect(await count('relation_assertion', project.id)).toBe(0);
    expect(await count('event', project.id)).toBeLessThan(10);
    const findings = await json<FindingList>('/api/v1/projects/fan-out/findings');
    expect(findings.items.map((f) => f.kind)).toEqual(['name-fan-out']);
    const [finding] = findings.items;
    expect(finding?.refs).toHaveLength(4000);
    expect(finding?.detail).toBe(
      'Nachricht „Bestellung“ wird von 2.000 Elementen geworfen und von 2.000 Elementen in ' +
        'anderen Prozessen gefangen; das sind 4.000.000 mögliche Paare. Die Regeln schlagen je ' +
        'Name höchstens 100 Paare vor, für diesen Namen darum keines; welche zusammengehören, ' +
        'entscheidet ein Mensch.',
    );
  }, 60_000);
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
