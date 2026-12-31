/**
 * Empty pools and subprocesses (M6 §3.12), against real PostgreSQL with the
 * real libraries: an upload stores their names beside the facts and what
 * agents see of them in the facts; what an older version stored is read again
 * when the server starts (`readEmptyBoxes`), which adds both, keeps every
 * judgement and answer, and offers the models that have some once more.
 * Whoever reads the open questions sees the names, agents too.
 */
import type {
  AgentScope,
  AmendModelResult,
  ClaimInput,
  DeclaredProcedure,
  EmptyBox,
  ImportResult,
  Model,
  ModelId,
  OpenQuestion,
  OpenQuestionActionBody,
  OpenQuestionActionResult,
  OpenQuestionPage,
  ProjectId,
  ProposeRelationResult,
  PutModelResult,
  RelationPage,
  RevisionFacts,
  RevisionId,
  RevisionPage,
  SubmitAnalysisInput,
  ValueChainFindingList,
} from '@analyzr/contracts';
import { NO_PROCESS_LABEL } from '@analyzr/contracts';
import { isDeepStrictEqual } from 'node:util';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { candidateReads, libraryAnalysis } from '../../src/analysis.ts';
import { createStore } from '../../src/db/store.ts';
import type { UnlinkedEvent } from '../../src/domain/use-cases/landscape.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import { chain, chainPath } from '../support/value-chain.ts';
import { mcpCaller } from '../support/mcp.ts';
import { C7, DEFS } from '../support/open-questions-synthetic.ts';
import {
  asAgent,
  claim,
  item,
  RELATIONS_PROCEDURE,
  submission,
  submit,
} from '../support/pipeline.ts';

const SALES = 'vertrieb/verkauf';
const DUNNING = 'finanzen/mahnwesen';
const CUSTOMER = `${SALES}#Pool_Kunde`;
const SUB = `${SALES}#Sub_Mahnung`;

/** Talks to a customer's pool and has a subprocess that stands for the dunning process. */
const sales = (note = 'Angebot schreiben') => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${DEFS} ${C7}>
  <bpmn:collaboration id="Collaboration_Verkauf">
    <bpmn:participant id="Pool_Verkauf" name="Vertrieb" processRef="Process_Verkauf" />
    <bpmn:participant id="Pool_Kunde" name="Kunde" />
    <bpmn:messageFlow id="Flow_Angebot" name="Angebot" sourceRef="Task_Angebot" targetRef="Pool_Kunde" />
  </bpmn:collaboration>
  <bpmn:process id="Process_Verkauf" name="Verkauf" isExecutable="true">
    <bpmn:startEvent id="Start_Verkauf" name="Anfrage erhalten" />
    <bpmn:task id="Task_Angebot" name="${note}" />
    <bpmn:callActivity id="Call_Versand" name="Versand beauftragen" />
    <bpmn:subProcess id="Sub_Mahnung" name="Mahnwesen" />
    <bpmn:endEvent id="End_Verkauf" name="Rechnung offen" />
  </bpmn:process>
</bpmn:definitions>
`;
const DUNNING_XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${DEFS} ${C7}>
  <bpmn:process id="Process_Mahnwesen" name="Mahnwesen" isExecutable="true">
    <bpmn:startEvent id="Start_Mahnung" name="Rechnung offen" />
    <bpmn:receiveTask id="Task_Post" name="Post öffnen" />
    <bpmn:endEvent id="End_Mahnung" name="Bezahlt" />
  </bpmn:process>
</bpmn:definitions>
`;
const BOXES: EmptyBox[] = [
  {
    kind: 'pool',
    ref: CUSTOMER,
    elementId: 'Pool_Kunde',
    name: 'Kunde',
    processId: null,
    scope: null,
    documentation: null,
  },
  {
    kind: 'subprocess',
    ref: SUB,
    elementId: 'Sub_Mahnung',
    name: 'Mahnwesen',
    processId: 'Process_Verkauf',
    scope: 'process',
    documentation: null,
  },
];
const TRIGGER = {
  type: 'trigger',
  from: `${SALES}#End_Verkauf`,
  to: `${DUNNING}#Start_Mahnung`,
} as const;
/** What a claim offers for the subprocess: the process of its name. */
const STANDS_FOR = ['call', SUB, `${DUNNING}#Process_Mahnwesen`, 'lexical', 1];
const PAIR_OF_SUB = { type: 'call', from: SUB, to: `${DUNNING}#Process_Mahnwesen` } as const;
const SCOPES: AgentScope[] = ['analyzr:read', 'analyzr:propose'];
const NAMELESS = 'Pool in „Vertrieb“';
const NAMED = 'Pool „Kunde“ in „Vertrieb“';

let database: TestDatabase;
let t: TestApp;
/** The server's start after an update, on the same database: it keeps no candidate pass. */
const restarted = (expectedProcedure?: () => DeclaredProcedure): TestApp =>
  startTestApp(database, {
    analysis: { ...libraryAnalysis, ...candidateReads() },
    ...(expectedProcedure ? { expectedProcedure } : {}),
  });
/** Model keys the library refuses, as a file the limits of a later version would. */
const refused = new Set<string>();
/** Times the server has no room for a model's file yet, by model key. */
const busy = new Map<string, number>();
/** Runs while a model's file is read, by model key. */
const meanwhile = new Map<string, () => Promise<void>>();

beforeAll(async () => {
  database = await createTestDatabase();
  t = startTestApp(database, {
    analysis: {
      ...libraryAnalysis,
      extract: async (xml, modelKey) => {
        if (refused.has(modelKey)) {
          return { ok: false, error: { code: 'too-complex', message: 'too much' } };
        }
        const left = busy.get(modelKey) ?? 0;
        if (left > 0) {
          busy.set(modelKey, left - 1);
          throw new Error('no room');
        }
        const run = meanwhile.get(modelKey);
        meanwhile.delete(modelKey);
        await run?.();
        return libraryAnalysis.extract(xml, modelKey);
      },
    },
  });
});

beforeEach(async () => {
  refused.clear();
  busy.clear();
  meanwhile.clear();
  // Every test starts with nothing left to read of the ones before.
  await database.db.execute(sql`UPDATE model_revision SET boxed_facts_hash = facts_hash
    WHERE boxed_facts_hash IS NULL`);
  await database.db.execute(sql`DELETE FROM pending_start_step`);
});

afterAll(async () => {
  await database.drop();
});

const api = (key: string, path = '') => `/api/v1/projects/${key}${path}`;

async function json<T>(call: Promise<Response>, status = 200): Promise<T> {
  const res = await call;
  expect(res.status, await res.clone().text()).toBe(status);
  return (await res.json()) as T;
}

const put = async (key: string, modelKey: string, xml: string, status = 201): Promise<Model> =>
  (await json<PutModelResult>(t.putModel(key, modelKey, xml), status)).model;

/** A project with both models. */
async function project(key: string): Promise<Model> {
  await t.createProject(key);
  await put(key, DUNNING, DUNNING_XML);
  return put(key, SALES, sales());
}

/**
 * What an older version left: revisions whose facts know no box; the version
 * before knew the boxes themselves (`boxes`), earlier ones not even those.
 */
async function asStoredBefore(keys: string | string[], boxes?: 'boxes'): Promise<void> {
  for (const key of [keys].flat()) {
    const { rows: revisions } = await database.db.execute<{
      project: ProjectId;
      model: ModelId;
      id: RevisionId;
    }>(sql`UPDATE model_revision SET boxed_facts_hash = NULL,
        empty_boxes = CASE WHEN ${boxes === 'boxes'} THEN empty_boxes END
      WHERE project_id = (SELECT id FROM project WHERE key = ${key})
      RETURNING project_id AS project, model_id AS model, id`);
    await database.db.execute(sql`DELETE FROM fact WHERE kind = 'subprocess'
      AND project_id = (SELECT id FROM project WHERE key = ${key})`);
    await database.db.execute(sql`UPDATE fact SET attrs = attrs - 'sourcePool' - 'targetPool'
      WHERE project_id = (SELECT id FROM project WHERE key = ${key})`);
    for (const { project, model, id } of revisions) {
      const stored = await createStore(database.db).read((tx) =>
        tx.revisions.facts(project, model, id),
      );
      const hash = libraryAnalysis.factsHash(stored?.facts ?? []);
      await database.db.execute(sql`UPDATE model_revision SET facts_hash = ${hash}
        WHERE project_id = ${project} AND id = ${id}`);
      await database.db.execute(sql`UPDATE analysis_task SET facts_hash = ${hash}
        WHERE project_id = ${project} AND revision_id = ${id}`);
    }
  }
}

const boxesOf = async (key: string, model: Model, revisionId = model.headRevisionId) =>
  (
    await json<RevisionFacts>(
      t.asOwner(api(key, `/models/${model.id}/revisions/${revisionId}/facts`)),
    )
  ).emptyBoxes;

/** The head's facts as they are stored, with their hash. */
async function factsOf(key: string, model: Model): Promise<Pick<RevisionFacts, 'facts'>> {
  const { facts } = await json<RevisionFacts>(
    t.asOwner(api(key, `/models/${model.id}/revisions/${model.headRevisionId}/facts`)),
  );
  return { facts };
}

async function poolQuestion(key: string): Promise<OpenQuestion> {
  const { items } = await json<OpenQuestionPage>(t.asOwner(api(key, '/open-questions?limit=200')));
  const found = items.filter((q) => q.kind === 'black-box-partner');
  expect(found).toHaveLength(1);
  return found[0] as OpenQuestion;
}

/** A person's link between two ends. */
const byHand = (key: string, link: { type: string; from: string; to: string }) =>
  json<ProposeRelationResult>(
    t.asOwner(api(key, '/relations'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...link, confidence: 1, rationale: 'Von Hand.' }),
    }),
  );

/** Withdraws every amendment of a model. */
const withdraw = (key: string, model: Model) =>
  json<{ model: Model }>(
    t.asOwner(api(key, `/models/${model.id}/amendments/withdrawal`), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    }),
    201,
  );

/** Gives the call of the sales model a target, as an amendment. */
const amend = (key: string, model: Model) =>
  json<AmendModelResult>(
    t.asOwner(api(key, `/models/${model.id}/amendments`), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'if-match': `"r${model.headRev ?? 0}"` },
      body: JSON.stringify({
        items: [{ elementId: 'Call_Versand', op: 'call-target', after: 'Process_Versand' }],
      }),
    }),
    201,
  );

const TABLES = [
  'project', 'model', 'model_revision', 'fact', 'relation', 'relation_assertion', 'analysis_task',
  'analysis_submission', 'no_link', 'finding', 'open_question_answer', 'model_amendment',
  'model_amendment_withdrawal', 'model_identity', 'event',
]; // prettier-ignore

/** Every row of every table a project's state lies in, without the boxes and the counter of events. */
async function rows(): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const table of TABLES) {
    const { rows } = await database.db.execute<{ row: string }>(
      sql.raw(`SELECT (to_jsonb(x) - 'empty_boxes' - 'boxed_facts_hash' - 'last_seq')::text AS row FROM "${table}" x
        ORDER BY 1`),
    );
    out[table] = rows.map((r) => r.row);
  }
  return out;
}

/** What a test reads of an event's row. */
interface EventRow {
  type: string;
}

const eventsOf = async (key: string) =>
  (
    await database.db.execute(sql`
      SELECT e.type, p.handle, e.subject_ref, e.payload
      FROM event e JOIN project x ON x.id = e.project_id JOIN principal p ON p.id = e.principal_id
      WHERE x.key = ${key} AND e.type = 'project.empty_boxes_read' ORDER BY e.seq`)
  ).rows;

describe('an upload', () => {
  it('stores the names beside the facts, and the pool is asked about by its name', async () => {
    const model = await project('upload');
    expect(await boxesOf('upload', model)).toEqual(BOXES);
    expect((await poolQuestion('upload')).subjectLabel).toBe(NAMED);
    expect(await t.useCases.readEmptyBoxes()).toEqual({ revisions: 0, projects: 0, failed: [] });
  });

  it('lists a task that talks to the pool among the events without a link, until it has one', async () => {
    await project('unlinked');
    const { secret } = await t.createToken('unlinked', SCOPES);
    const agent = await mcpCaller(t, secret);
    const listed = async (kinds: string[]) => {
      const { data } = await agent.call('find_unlinked_events', { projectId: 'unlinked', kinds });
      return (data as unknown as { items: { ref: string; kind: string }[] }).items;
    };
    const TASK = `${SALES}#Task_Angebot`;
    try {
      // Its kind does not say what it does, so it names the pool.
      expect(await listed(['msg_throw'])).toEqual([
        expect.objectContaining({ ref: TASK, kind: 'task', sendsTo: ['Kunde'] }),
      ]);
      expect((await listed(['msg_throw']))[0]).not.toHaveProperty('receivesFrom');
      // It sends: it is no catch, and no signal.
      expect(await listed(['msg_catch', 'sig_throw'])).toMatchObject([
        { ref: `${DUNNING}#Task_Post` },
      ]);
      await agent.call('propose_relation', {
        projectId: 'unlinked',
        ...item('message', TASK, `${DUNNING}#Task_Post`),
        confidence: 0.5,
        question: 'Geht das Angebot an die Post im Mahnwesen?',
      });
      expect(await listed(['msg_throw'])).toEqual([]);
    } finally {
      await agent.close();
    }
  });

  it('lists a task that sends and receives until both sides have a link', async () => {
    await t.createProject('two-sided');
    const both = sales().replace(
      '<bpmn:messageFlow',
      '<bpmn:messageFlow id="Flow_Zusage" sourceRef="Pool_Kunde" targetRef="Task_Angebot" /><bpmn:messageFlow',
    );
    await put('two-sided', SALES, both);
    await put('two-sided', DUNNING, DUNNING_XML);
    const agent = await mcpCaller(t, (await t.createToken('two-sided', SCOPES)).secret);
    const task = async (kinds = ['msg_throw', 'msg_catch']) => {
      const args = { projectId: 'two-sided', kinds };
      const { data } = await agent.call('find_unlinked_events', args);
      const { items } = data as unknown as { items: UnlinkedEvent[] };
      const found = items.find((i) => i.ref === `${SALES}#Task_Angebot`);
      return found && { sendsTo: found.sendsTo, receivesFrom: found.receivesFrom };
    };
    try {
      expect(await task()).toEqual({ sendsTo: ['Kunde'], receivesFrom: ['Kunde'] });
      await agent.call('propose_relation', {
        projectId: 'two-sided',
        ...item('message', `${SALES}#Task_Angebot`, `${DUNNING}#Task_Post`),
        confidence: 0.5,
        question: 'Geht das Angebot an die Post im Mahnwesen?',
      });
      expect(await task()).toEqual({ sendsTo: undefined, receivesFrom: ['Kunde'] });
      expect(await task(['msg_throw'])).toBeUndefined();
      expect(await task(['msg_catch'])).toEqual({ sendsTo: undefined, receivesFrom: ['Kunde'] });
    } finally {
      await agent.close();
    }
  });

  it('lists no task a person linked by hand, whichever way the link is drawn', async () => {
    await project('by-hand');
    const agent = await mcpCaller(t, (await t.createToken('by-hand', SCOPES)).secret);
    const listed = async () => {
      const { data } = await agent.call('find_unlinked_events', { projectId: 'by-hand' });
      return (data as unknown as { items: UnlinkedEvent[] }).items.map((i) => i.ref);
    };
    const TASK = `${SALES}#Task_Angebot`;
    try {
      expect(await listed()).toContain(TASK);
      // The task sends; the link is drawn towards it.
      const link = { type: 'manual', from: `${DUNNING}#Process_Mahnwesen`, to: TASK };
      await byHand('by-hand', link);
      expect(await listed()).not.toContain(TASK);
    } finally {
      await agent.close();
    }
  });

  it('has a link it only hints at judged by whichever model comes last', async () => {
    await t.createProject('partner-later');
    await put('partner-later', SALES, sales());
    const agent = asAgent(t, (await t.createToken('partner-later', SCOPES)).secret);
    const analyse = async (modelKey: string, noLinks: SubmitAnalysisInput['noLinks'] = []) => {
      const [c] = await claim(agent, { projectId: 'partner-later', modelKey });
      if (!c) throw new Error(`no task of ${modelKey}`);
      await submit(agent, c.taskId, submission(c, [], { noLinks }));
      return c.input;
    };
    await analyse(SALES);
    // Its partner is uploaded once the subprocess's model is done: nothing queues that again.
    await put('partner-later', DUNNING, DUNNING_XML);
    const no = { ...PAIR_OF_SUB, reason: 'no-evidence: nein.' };
    const { candidates } = await analyse(DUNNING, [no]);
    expect(candidates).toContainEqual(STANDS_FOR);
    expect(await claim(agent, { projectId: 'partner-later' })).toEqual([]);
    // A partner that changes has the pair judged again, too.
    await put('partner-later', DUNNING, DUNNING_XML.replace('"Bezahlt"', '"Erledigt"'), 200);
    expect((await analyse(DUNNING)).candidates).toContainEqual(STANDS_FOR);
  });

  it('assigns no pair at a task that is no end any more', async () => {
    const model = await project('no-end');
    const PAIR = { from: `${SALES}#Task_Angebot`, to: `${DUNNING}#Task_Post` };
    await json(
      t.asToken((await t.createToken('no-end', SCOPES)).secret, api('no-end', '/relations'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...item('message', PAIR.from, PAIR.to),
          confidence: 0.5,
          question: 'Geht das Angebot an die Post im Mahnwesen?',
        }),
      }),
    );
    const state = async () => {
      const { items } = await json<RelationPage>(
        t.asOwner(api('no-end', '/relations?status=proposed&limit=200')),
      );
      return items.find((r) => r.from === PAIR.from)?.endpointState;
    };
    expect(await state()).toBe('ok');
    // The flow to the pool goes, the task stays: it states and hints at nothing.
    await put('no-end', SALES, sales().replace(/<bpmn:messageFlow [^>]*>/, ''), 200);
    expect(await state()).toBe('missing');
    expect(model.key).toBe(SALES);
  });

  it('takes a name with half a surrogate pair, which a JSON column refuses', async () => {
    await t.createProject('half');
    const xml = sales().replace('name="Kunde"', 'name="Kunde &#55357;"');
    const model = await put('half', SALES, xml);
    expect((await boxesOf('half', model))?.[0]?.name).toBe('Kunde \ufffd');
  });

  it('shows the names to agents that read the open questions, as to people', async () => {
    await project('listed');
    const agent = await mcpCaller(t, (await t.createToken('listed', SCOPES)).secret);
    try {
      const listed = await agent.call('list_open_questions', { projectId: 'listed' });
      const { items } = listed.data as unknown as OpenQuestionPage;
      expect(items.find((q) => q.kind === 'black-box-partner')?.subjectLabel).toBe(NAMED);
    } finally {
      await agent.close();
    }
  });

  it('shows a claim what the model shows of them, once an older model is read as well', async () => {
    for (const key of ['shown-new', 'shown-old']) {
      await project(key);
      if (key === 'shown-old') {
        await asStoredBefore(key);
        await t.useCases.readEmptyBoxes();
      }
      const pool = await poolQuestion(key);
      await json(
        t.asOwner(api(key, `/open-questions/${pool.id}/answers`), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: 'Privatkunden.' }),
        }),
        201,
      );
    }
    const shown = async (key: string) => {
      const agent = asAgent(t, (await t.createToken(key, SCOPES)).secret);
      const claimed = await claim(agent, { projectId: key, max: 2 });
      expect(claimed.map((c) => c.modelKey).sort()).toEqual([DUNNING, SALES]);
      return claimed
        .sort((a, b) => (a.modelKey < b.modelKey ? -1 : 1))
        .map((c) => JSON.stringify(c.input))
        .map((text) => text.replaceAll(/[a-z]{3}_[0-9A-Z]{26}/g, 'id').replaceAll(key, 'project'))
        .map((text) => text.replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'time'))
        .map((text) => JSON.parse(text) as ClaimInput);
    };
    const claimed = await shown('shown-new');
    expect(claimed).toEqual(await shown('shown-old'));
    const [dunning, own] = claimed;
    expect(JSON.stringify(own?.answers)).toContain('Privatkunden.');
    const drawn = own?.facts.filter((f) => f.ref === SUB || f.kind === 'message_flow');
    expect(drawn).toMatchObject([
      { ref: `${SALES}#Flow_Angebot`, toPool: 'Kunde' },
      { ref: SUB, kind: 'subprocess', label: 'Mahnwesen' },
    ]);
    expect(drawn?.[0]).not.toHaveProperty('fromPool');
    // The pair goes to the first claim of its two models.
    expect([...(dunning?.candidates ?? []), ...(own?.candidates ?? [])]).toContainEqual(STANDS_FOR);
  });
});

describe('a subprocess named like a process', () => {
  const act = (key: string, q: OpenQuestion, body: OpenQuestionActionBody) =>
    json<OpenQuestionActionResult>(
      t.asOwner(api(key, `/open-questions/${q.id}/actions`), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      201,
    );
  const sameName = async (key: string, state = 'open') =>
    (
      await json<OpenQuestionPage>(
        t.asOwner(api(key, `/open-questions?limit=200&kind=same-name-process&state=${state}`)),
      )
    ).items;

  it('is linked to it, once a person says yes, which agents see', async () => {
    await project('yes');
    const [q] = await sameName('yes');
    expect(q).toMatchObject({
      subjectLabel: 'Teilprozess „Mahnwesen“ in „Vertrieb“',
      text: 'Steht der Teilprozess für den Prozess „Mahnwesen“?',
    });
    const link = q?.actions.find((a) => a.primary);
    if (!q || !link?.target) throw new Error('nothing to link');
    const { relations } = await act('yes', q, { type: 'link', targets: [link.target] });
    expect(relations).toMatchObject([
      {
        effect: 'manual',
        relation: {
          type: 'manual',
          status: 'accepted',
          from: SUB,
          to: `${DUNNING}#Process_Mahnwesen`,
        },
      },
    ]);
    expect(await sameName('yes')).toEqual([]);
    const agent = asAgent(t, (await t.createToken('yes', SCOPES)).secret);
    const claimed = await claim(agent, { projectId: 'yes', max: 2 });
    expect(JSON.stringify(claimed)).toContain(
      'Aus „Offene Fragen“: Der Teilprozess steht für diesen Prozess.',
    );
  });

  it('is proposed by an agent as a question only, which a person decides', async () => {
    await project('asked');
    const agent = asAgent(t, (await t.createToken('asked', SCOPES)).secret);
    const [task] = await claim(agent, { projectId: 'asked', modelKey: SALES });
    if (!task) throw new Error('no task');
    const link = item('call', SUB, `${DUNNING}#Process_Mahnwesen`);
    const question = 'Steht der Teilprozess „Mahnwesen“ (Verkauf) für den Prozess „Mahnwesen“?';
    const refused = await submit(
      agent,
      task.taskId,
      submission(task, [{ ...link, confidence: 0.9, question: null }]),
    );
    expect(refused.items).toMatchObject([{ result: 'invalid:question-required' }]);
    expect(await sameName('asked')).toHaveLength(1);

    // The same outside the pipeline.
    const caller = await mcpCaller(t, (await t.createToken('asked', SCOPES)).secret);
    try {
      const propose = (extra: object) =>
        caller.call('propose_relation', { projectId: 'asked', ...link, ...extra });
      expect(JSON.stringify(await propose({ confidence: 0.9, question }))).toContain(
        'question-required',
      );
      const made = await propose({ confidence: 0.7, question });
      expect(made.data).toMatchObject({ relation: { status: 'proposed', from: SUB } });
    } finally {
      await caller.close();
    }
    // With the agent's reason in view it is decided under „Prüfen“, not asked about twice.
    expect(await sameName('asked')).toEqual([]);
  });

  it('calls the process it stands for in the value chain’s findings', async () => {
    await project('chained');
    const steps = [{ id: 'step-vertrieb', name: 'Vertrieb' }];
    const write = (path: string, method: string, body: unknown, headers = {}) =>
      t.asOwner(chainPath('chained', path), {
        method,
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      });
    await json(write('/content', 'PUT', chain({ steps }), { 'if-none-match': '*' }), 201);
    const process = `${SALES}#Process_Verkauf`;
    const placed = { kind: 'manual', step: 'step-vertrieb', process, rationale: 'Vertrieb.' };
    await json(write('/placements', 'POST', placed));
    const [q] = await sameName('chained');
    if (!q) throw new Error('not asked');
    await act('chained', q, { type: 'link', targets: [`${DUNNING}#Process_Mahnwesen`] });
    // The link a person makes is a manual one; an agent's proposal, accepted, is the call.
    await database.db.execute(sql`UPDATE relation SET type = 'call' WHERE from_ref = ${SUB}
      AND project_id = (SELECT id FROM project WHERE key = 'chained')`);
    const { items } = await json<ValueChainFindingList>(
      t.asOwner(chainPath('chained', '/findings')),
    );
    expect(items.find((f) => f.process === `${DUNNING}#Process_Mahnwesen`)).toMatchObject({
      calledFrom: [{ elementId: 'step-vertrieb', process }],
    });
  });

  it('has one relation to it, also where a person links by hand what an agent proposed', async () => {
    const pair = { from: SUB, to: `${DUNNING}#Process_Mahnwesen` };
    const relations = async (key: string) =>
      (await json<RelationPage>(t.asOwner(api(key, '/relations?limit=200')))).items
        .filter((r) => r.from === SUB)
        .map((r) => [r.type, r.status]);
    await project('proposed-first');
    const { secret } = await t.createToken('proposed-first', SCOPES);
    await json(
      t.asToken(secret, api('proposed-first', '/relations'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...item('call', pair.from, pair.to),
          confidence: 0.6,
          question: 'Steht „Mahnwesen“ für den Prozess?',
        }),
      }),
    );
    const manual = { type: 'manual', ...pair };
    expect(await byHand('proposed-first', manual)).toMatchObject({
      result: 'applied',
      relation: { type: 'call', status: 'accepted' },
    });
    // Once more it is there already, as it is where a rule or a person accepted the call.
    expect(await byHand('proposed-first', manual)).toMatchObject({
      result: 'duplicate',
      relation: { type: 'call', status: 'accepted' },
    });
    expect(await relations('proposed-first')).toEqual([['call', 'accepted']]);
    const { items } = await json<OpenQuestionPage>(
      t.asOwner(api('proposed-first', '/open-questions?limit=200&kind=agent-question')),
    );
    expect(items.filter((q) => q.state === 'open')).toEqual([]);

    // Without a proposal it is the person's own.
    await project('by-hand-first');
    expect(await byHand('by-hand-first', manual)).toMatchObject({ relation: { type: 'manual' } });
    expect(await relations('by-hand-first')).toEqual([['manual', 'accepted']]);
  });

  it('is linked to no process of another name', async () => {
    await project('else');
    const [q] = await sameName('else');
    if (!q) throw new Error('not asked');
    const res = await t.asOwner(api('else', `/open-questions/${q.id}/actions`), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'link', targets: [`${SALES}#Process_Verkauf`] }),
    });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ reason: 'action-not-offered' });
    expect((await sameName('else')).map((x) => x.id)).toEqual([q.id]);
  });

  it('is answered by a no, which agents read as an answer, not as a partner outside', async () => {
    await project('no');
    const [q] = await sameName('no');
    if (!q) throw new Error('not asked');
    const { answer } = await act('no', q, { type: 'outside' });
    expect(answer).toMatchObject({ role: 'outside-mark' });
    expect(await sameName('no')).toEqual([]);
    expect(await sameName('no', 'answered')).toMatchObject([{ id: q.id, actions: q.actions }]);
    const agent = asAgent(t, (await t.createToken('no', SCOPES)).secret);
    const claimed = await claim(agent, { projectId: 'no', max: 2 });
    const own = claimed.find((c) => c.modelKey === SALES)?.input as ClaimInput;
    expect(own.answers).toEqual([
      {
        subject: SUB,
        question: 'Steht der Teilprozess für den Prozess „Mahnwesen“?',
        text: `${NO_PROCESS_LABEL}.`,
        at: expect.any(String) as string,
      },
    ]);

    await json(
      t.asOwner(api('no', `/open-questions/${q.id}/answers/${answer?.id}/withdrawal`), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
      201,
    );
    expect((await sameName('no')).map((x) => x.id)).toEqual([q.id]);
  });
});

describe('models stored before', () => {
  it('are read once: nothing judged or answered moves, agents get those with boxes once more', async () => {
    const model = await project('before');
    await project('other');
    const facts = await factsOf('before', model);
    const { secret } = await t.createToken('before', SCOPES);
    const agent = asAgent(t, secret);
    // Judged as the version before left it, which knew no box.
    await asStoredBefore(['before', 'other']);
    for (const c of await claim(agent, { projectId: 'before', max: 2 })) {
      await submit(
        agent,
        c.taskId,
        submission(c, c.modelKey === SALES ? [item(TRIGGER.type, TRIGGER.from, TRIGGER.to)] : []),
      );
    }
    expect(await boxesOf('before', model)).toBeNull();
    expect(await factsOf('before', model)).not.toEqual(facts);
    expect(await claim(agent, { projectId: 'before' })).toEqual([]);
    const question = await poolQuestion('before');
    expect(question.subjectLabel).toBe(NAMELESS);
    const stored = await rows();

    expect(await t.useCases.readEmptyBoxes()).toEqual({ revisions: 4, projects: 2, failed: [] });

    const after = await rows();
    const moved = TABLES.filter((x) => !isDeepStrictEqual(after[x], stored[x])).sort();
    expect(moved).toEqual(['analysis_task', 'event', 'fact']);
    const kept = new Set(stored.event);
    expect(
      after.event?.filter((row) => !kept.has(row)).map((row) => (JSON.parse(row) as EventRow).type),
    ).toEqual(expect.arrayContaining(['project.empty_boxes_read', 'project.empty_boxes_read']));
    // As an upload stores them today.
    expect(await factsOf('before', model)).toEqual(facts);
    const again = await claim(asAgent(restarted(), secret), { projectId: 'before', max: 2 });
    expect(again.map((c) => c.modelKey)).toEqual([SALES]);
    expect(again[0]?.input.candidates).toContainEqual(STANDS_FOR);
    expect(await boxesOf('before', model)).toEqual(BOXES);
    expect(await poolQuestion('before')).toEqual({ ...question, subjectLabel: NAMED });
    for (const key of ['before', 'other']) {
      expect(await eventsOf(key)).toEqual([
        {
          type: 'project.empty_boxes_read',
          handle: 'analyzr-rules',
          subject_ref: null,
          payload: { revisions: 1 },
        },
      ]);
    }

    // The next start finds nothing to do.
    expect(await t.useCases.readEmptyBoxes()).toEqual({ revisions: 0, projects: 0, failed: [] });
    expect(await eventsOf('before')).toHaveLength(1);
  });

  it('are the ones the server works with: heads, and the uploads behind amended heads', async () => {
    const uploaded = await project('amended');
    const first = uploaded.headRevisionId ?? '';
    const latest = await put('amended', SALES, sales('Angebot erstellen'), 200);
    const result = await amend('amended', latest);
    const gone = await put('amended', 'z/weg', DUNNING_XML);
    expect(
      (await t.asOwner(api('amended', `/models/${gone.id}`), { method: 'DELETE' })).status,
    ).toBe(204);
    await asStoredBefore('amended');

    // The dunning model, the amended head and the upload it rests on.
    expect(await t.useCases.readEmptyBoxes()).toEqual({ revisions: 3, projects: 1, failed: [] });
    expect(await boxesOf('amended', result.model)).toEqual(BOXES);
    expect(await boxesOf('amended', latest)).toEqual(BOXES);
    expect(await boxesOf('amended', latest, first)).toBeNull();

    // Withdrawing the amendment takes the upload's stored facts back, with its boxes.
    const back = await withdraw('amended', latest);
    expect(back.model.headRevisionId).not.toBe(result.model.headRevisionId);
    expect(await boxesOf('amended', back.model)).toEqual(BOXES);
    const { items } = await json<RevisionPage>(
      t.asOwner(api('amended', `/models/${latest.id}/revisions?limit=50`)),
    );
    expect(items).toHaveLength(4);
  });

  it('reach a head a withdrawal makes of the uploaded bytes while they are read', async () => {
    const uploaded = await project('withdrawn');
    const facts = await factsOf('withdrawn', uploaded);
    expect(facts.facts.filter((f) => f.kind === 'subprocess')).toHaveLength(1);
    await amend('withdrawn', uploaded);
    await asStoredBefore('withdrawn');
    let back: Model | undefined;
    // The first of the two files of the sales model; its boxes are stored after both.
    meanwhile.set(SALES, async () => {
      back = (await withdraw('withdrawn', uploaded)).model;
    });
    expect(await t.useCases.readEmptyBoxes()).toMatchObject({ projects: 1, failed: [] });
    if (!back) throw new Error('nothing withdrawn');
    expect(await boxesOf('withdrawn', back)).toEqual(BOXES);
    expect(await factsOf('withdrawn', back)).toEqual(facts);
    expect(await t.useCases.readEmptyBoxes()).toEqual({ revisions: 0, projects: 0, failed: [] });
  });

  it('wait for room on the server, a few times', async () => {
    const { projectId } = await project('busy');
    await asStoredBefore('busy');
    busy.set(SALES, 3);
    expect(await t.useCases.readEmptyBoxes([1, 1])).toEqual({
      revisions: 1,
      projects: 1,
      failed: [{ projectId, modelKey: SALES, error: 'no room' }],
    });
    busy.set(SALES, 2);
    expect(await t.useCases.readEmptyBoxes([1, 1])).toEqual({
      revisions: 1,
      projects: 1,
      failed: [],
    });
    expect((await poolQuestion('busy')).subjectLabel).toBe(NAMED);
  });

  it('without an empty box leave the project as last changed', async () => {
    await t.createProject('none');
    const model = await put('none', DUNNING, DUNNING_XML);
    await asStoredBefore('none');
    expect(await t.useCases.readEmptyBoxes()).toEqual({ revisions: 1, projects: 1, failed: [] });
    expect(await boxesOf('none', model)).toEqual([]);
    expect(await eventsOf('none')).toEqual([]);
  });

  it('that cannot be read now keep their questions and are tried again', async () => {
    const model = await project('refused');
    await asStoredBefore('refused');
    refused.add(SALES);
    const { projectId } = model;
    expect(await t.useCases.readEmptyBoxes()).toEqual({
      revisions: 1,
      projects: 1,
      failed: [{ projectId, modelKey: SALES, error: 'too-complex: too much' }],
    });
    expect((await poolQuestion('refused')).subjectLabel).toBe(NAMELESS);
    // The dunning model has no box, so nothing a reader sees changed: no event.
    expect(await t.useCases.readEmptyBoxes()).toMatchObject({ revisions: 0, projects: 0 });
    expect(await eventsOf('refused')).toEqual([]);

    refused.clear();
    expect(await t.useCases.readEmptyBoxes()).toEqual({ revisions: 1, projects: 1, failed: [] });
    expect((await poolQuestion('refused')).subjectLabel).toBe(NAMED);
  });

  it('of a project whose write fails keep no other project from its turn', async () => {
    const { projectId } = await project('broken');
    await project('next');
    await asStoredBefore(['broken', 'next']);
    await database.db.execute(
      sql.raw(`
        CREATE FUNCTION test_break_boxes() RETURNS trigger LANGUAGE plpgsql AS
          $$ BEGIN RAISE EXCEPTION 'broken'; END $$;
        CREATE TRIGGER test_break_boxes BEFORE INSERT ON event FOR EACH ROW
          WHEN (NEW.project_id = '${projectId}') EXECUTE FUNCTION test_break_boxes();`),
    );
    try {
      const { failed, ...done } = await t.useCases.readEmptyBoxes();
      expect(done).toEqual({ revisions: 2, projects: 1 });
      expect(failed).toEqual([{ projectId, error: expect.any(String) as string }]);
    } finally {
      await database.db.execute(sql`DROP FUNCTION test_break_boxes CASCADE`);
    }
    expect((await poolQuestion('broken')).subjectLabel).toBe(NAMELESS);
    expect((await poolQuestion('next')).subjectLabel).toBe(NAMED);
    expect(await t.useCases.readEmptyBoxes()).toEqual({ revisions: 2, projects: 1, failed: [] });
  });

  it('of the version before get them from the boxes it stored, without reading a file', async () => {
    const model = await project('version-before');
    const facts = await factsOf('version-before', model);
    await asStoredBefore('version-before', 'boxes');
    refused.add(SALES).add(DUNNING);
    // What that version stored without a box waits for its turn as well: it adds nothing.
    expect(await t.useCases.readEmptyBoxes()).toEqual({ revisions: 2, projects: 1, failed: [] });
    expect(await factsOf('version-before', model)).toEqual(facts);
    expect(await t.useCases.readEmptyBoxes()).toEqual({ revisions: 0, projects: 0, failed: [] });
  });

  it('keep a head of the same facts what it was: a new layout, and a withdrawn amendment', async () => {
    const model = await project('same-facts');
    const hashOf = async () => {
      const { rows } = await database.db.execute<{ hash: string }>(sql`
        SELECT r.facts_hash AS hash FROM model m JOIN model_revision r ON r.id = m.head_revision_id
        WHERE m.id = ${model.id}`);
      return rows[0]?.hash;
    };
    await asStoredBefore('same-facts');
    const before = await hashOf();
    await t.useCases.readEmptyBoxes();
    const again = async (xml: string) => {
      const form = new FormData();
      form.append('files', new File([xml], `${SALES}.bpmn`));
      const { impact } = await json<ImportResult>(
        t.asOwner(api('same-facts', '/imports?dryRun=true'), {
          method: 'POST',
          body: form,
        }),
      );
      return impact?.files.find((m) => m.modelKey === SALES)?.factsChanged;
    };
    const laidOut = sales().replace('</bpmn:process>', '\n  </bpmn:process>');
    expect(await again(laidOut)).toBe(false);
    expect(await again(sales('Angebot erstellen'))).toBe(true);
    const moved = await put('same-facts', SALES, laidOut, 200);
    expect(moved.headRev).toBe(2);
    expect(await hashOf()).toBe(before);

    await amend('same-facts', moved);
    expect(await hashOf()).not.toBe(before);
    await withdraw('same-facts', moved);
    expect(await hashOf()).toBe(before);
    // A box of another name is another fact.
    await put('same-facts', SALES, laidOut.replace('"Mahnwesen"', '"Inkasso"'), 200);
    expect(await hashOf()).not.toBe(before);
  });
});

describe('a model stored before whose only box goes, or comes back', () => {
  /** The sales model with the subprocess as its only box, and without any. */
  const BOXED = sales()
    .replace(/<bpmn:messageFlow [^>]*>/, '')
    .replace(/<bpmn:participant id="Pool_Kunde"[^>]*>/, '');
  const PLAIN = BOXED.replace(/<bpmn:subProcess [^>]*>/, '');

  /** Both models as the version before left them, read by the server's start. */
  async function updated(key: string) {
    await t.createProject(key);
    await put(key, DUNNING, DUNNING_XML);
    const model = await put(key, SALES, BOXED);
    await asStoredBefore(key);
    const server = restarted();
    expect(await server.useCases.readEmptyBoxes()).toMatchObject({ projects: 1, failed: [] });
    return { model, server, secret: (await t.createToken(key, SCOPES)).secret };
  }
  const dryRun = async (server: TestApp, key: string, xml: string) => {
    const form = new FormData();
    form.append('files', new File([xml], `${SALES}.bpmn`));
    const { impact } = await json<ImportResult>(
      server.asOwner(api(key, '/imports?dryRun=true'), { method: 'POST', body: form }),
    );
    if (!impact) throw new Error('no impact');
    return impact;
  };
  /** Claims and submits all there is; what the claims offered. */
  const judgeAll = async (server: TestApp, secret: string, key: string) => {
    const agent = asAgent(server, secret);
    const claimed = await claim(agent, { projectId: key, max: 2 });
    for (const c of claimed) await submit(agent, c.taskId, submission(c, []));
    return claimed.flatMap((c) => c.input.candidates ?? []);
  };
  const upload = (server: TestApp, key: string, xml: string) =>
    json<PutModelResult>(server.putModel(key, SALES, xml), 200);

  it('is offered with the pairs of the facts it has, whatever a dry run looked at', async () => {
    const { server, secret } = await updated('dry-run');
    expect((await dryRun(server, 'dry-run', PLAIN)).files).toMatchObject([{ factsChanged: true }]);
    expect(await judgeAll(server, secret, 'dry-run')).toContainEqual(STANDS_FOR);
  });

  it('is judged again each time, with the box and without', async () => {
    const { server, secret } = await updated('back');
    expect(await judgeAll(server, secret, 'back')).toContainEqual(STANDS_FOR);
    await upload(server, 'back', PLAIN);
    const without = await judgeAll(server, secret, 'back');
    expect(JSON.stringify(without)).not.toContain('Sub_Mahnung');
    expect((await dryRun(server, 'back', BOXED)).files).toMatchObject([{ factsChanged: true }]);
    await upload(server, 'back', BOXED);
    expect(await claim(asAgent(server, secret), { projectId: 'back' })).toMatchObject([
      { modelKey: SALES },
    ]);
  });

  it('shares no candidates with the same model of a project without the box', async () => {
    const { server, secret } = await updated('two-boxed');
    await t.createProject('two-plain');
    await put('two-plain', DUNNING, DUNNING_XML);
    await put('two-plain', SALES, PLAIN);
    const plain = (await t.createToken('two-plain', SCOPES)).secret;
    const without = await judgeAll(server, plain, 'two-plain');
    expect(JSON.stringify(without)).not.toContain('Sub_Mahnung');
    expect(await judgeAll(server, secret, 'two-boxed')).toContainEqual(STANDS_FOR);
  });

  it('has nothing left to judge when it is deleted and uploaded again, as its dry run says', async () => {
    const { model, server, secret } = await updated('revived');
    // Every pair gets a verdict, which only its facts' name keeps.
    const agent = asAgent(server, secret);
    for (const c of await claim(agent, { projectId: 'revived', max: 2 })) {
      const noLinks = (c.input.candidates ?? []).map(([type, from, to]) => ({
        type,
        from,
        to,
        reason: 'no-evidence: Nichts verbindet die beiden.',
      }));
      await submit(agent, c.taskId, submission(c, [], { noLinks }));
    }
    const gone = await t.asOwner(api('revived', `/models/${model.id}`), { method: 'DELETE' });
    expect(gone.status).toBe(204);
    const { relationsTasks } = await dryRun(server, 'revived', BOXED);
    const { revision } = await json<PutModelResult>(server.putModel('revived', SALES, BOXED), 201);
    const { rows } = await database.db.execute<{ names: number }>(sql`
      SELECT count(DISTINCT facts_hash)::int AS names FROM model_revision
      WHERE model_id = ${model.id}`);
    expect(revision.rev).toBe(2);
    expect(rows).toEqual([{ names: 1 }]);
    const [again] = await claim(asAgent(server, secret), { projectId: 'revived', max: 2 });
    expect(relationsTasks.pairs).toBe(0);
    expect(again?.input.candidates ?? []).toEqual([]);
  });
});

describe('an update of models judged before', () => {
  const NEXT: DeclaredProcedure = { ...RELATIONS_PROCEDURE, version: '9.9.9' };
  const link = () => item(TRIGGER.type, TRIGGER.from, TRIGGER.to);

  /** Judged by one agent under the version before; the release waits for its first start. */
  async function judgedBefore(key: string) {
    const model = await project(key);
    await asStoredBefore(key);
    const { secret } = await t.createToken(key, SCOPES);
    const agent = asAgent(t, secret);
    const [sent] = await claim(agent, { projectId: key, modelKey: SALES });
    if (!sent) throw new Error('no task of the sales model');
    await submit(agent, sent.taskId, submission(sent, [link()]));
    await database.db.execute(sql`INSERT INTO pending_start_step (project_id, step)
      SELECT id, 'offer-release' FROM project WHERE key = ${key}`);
    return { model, secret, agent };
  }
  const start = async (): Promise<TestApp> => {
    const server = restarted(() => NEXT);
    expect(await server.useCases.readEmptyBoxes()).toMatchObject({ projects: 1, failed: [] });
    expect(await server.useCases.offerRelease()).toEqual({ done: 1, failed: [] });
    return server;
  };
  const relationOf = async (key: string) => {
    const { items } = await json<RelationPage>(t.asOwner(api(key, '/relations?limit=200')));
    return items.find((r) => r.from === TRIGGER.from && r.to === TRIGGER.to);
  };
  const claimOf = async (server: TestApp, secret: string, projectId: string, modelKey: string) => {
    const [c] = await claim(asAgent(server, secret), { projectId, modelKey });
    if (!c) throw new Error(`no task of ${modelKey}`);
    return c;
  };

  it('keeps an objection until its pair is judged again', async () => {
    const { secret } = await judgedBefore('objection');
    const other = asAgent(t, (await t.createToken('objection', SCOPES)).secret);
    const [received] = await claim(other, { projectId: 'objection', modelKey: DUNNING });
    if (!received) throw new Error('no task of the dunning model');
    const against = { ...TRIGGER, reason: 'near-miss: andere Rechnung.' };
    await submit(other, received.taskId, submission(received, [], { noLinks: [against] }));
    const disputed = await relationOf('objection');
    expect(disputed?.noLinks).toMatchObject([{ origin: DUNNING }]);

    const server = await start();
    expect(await relationOf('objection')).toMatchObject({
      status: 'proposed',
      noLinks: disputed?.noLinks,
    });
    // The box's model leaves the pair to the queued dunning model, and so what stands on it.
    const first = await claimOf(server, secret, 'objection', SALES);
    const left = await submit(
      asAgent(server, secret),
      first.taskId,
      submission(first, [], { procedure: NEXT }),
    );
    expect(left).toMatchObject({ withdrawn: 0, withdrawnNoLinks: 0 });
    expect((await relationOf('objection'))?.noLinks).toEqual(disputed?.noLinks);
  });

  it('keeps an objection to a model that was deleted, or had another head, at the update', async () => {
    for (const how of ['deleted', 'replaced']) {
      const key = `objection-${how}`;
      const { model } = await judgedBefore(key);
      const other = asAgent(t, (await t.createToken(key, SCOPES)).secret);
      const [received] = await claim(other, { projectId: key, modelKey: DUNNING });
      if (!received) throw new Error('no task of the dunning model');
      const against = { ...TRIGGER, reason: 'near-miss: andere Rechnung.' };
      await submit(other, received.taskId, submission(received, [], { noLinks: [against] }));
      if (how === 'deleted') {
        await t.asOwner(api(key, `/models/${model.id}`), { method: 'DELETE' });
      } else {
        await put(key, SALES, sales('Angebot erstellen'), 200);
        await database.db.execute(sql`UPDATE model_revision SET boxed_facts_hash = NULL
          WHERE model_id = ${model.id}`);
      }
      const server = await start();
      await json(server.putModel(key, SALES, sales()), how === 'deleted' ? 201 : 200);
      expect((await relationOf(key))?.noLinks, how).toMatchObject([{ origin: DUNNING }]);
    }
  });

  it('leaves open what a rule did not accept before', async () => {
    const { secret } = await judgedBefore('rules');
    await json(
      t.asOwner(api('rules', '/auto-accept-rules'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'gleiche Namen',
          kind: 'relation',
          tier: 'lexical',
          minConfidence: 0.5,
          enabled: true,
        }),
      }),
      201,
    );
    const server = await start();
    const again = await claimOf(server, secret, 'rules', SALES);
    // The box's own pair is new to the agents, beside the one judged before: the partner has it.
    expect(again.input.skip).toContainEqual(expect.objectContaining(PAIR_OF_SUB));
    await submit(
      asAgent(server, secret),
      again.taskId,
      submission(again, [link()], { procedure: NEXT }),
    );
    expect((await relationOf('rules'))?.status).toBe('proposed');
  });

  it('lets an agent that was at work submit, and gives the model one follow-up', async () => {
    const { secret } = await judgedBefore('at-work');
    await json(
      t.asOwner(api('at-work', '/analyses/requeue'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ modelKeys: [SALES] }),
      }),
    );
    const running = await claimOf(t, secret, 'at-work', SALES);
    const server = await start();
    const agent = asAgent(server, secret);
    await submit(agent, running.taskId, submission(running, [link()]));
    const next = await claimOf(server, secret, 'at-work', SALES);
    expect(next.input.skip).toContainEqual(expect.objectContaining(PAIR_OF_SUB));
  });

  it('keeps a note on a model drawn without an engine', async () => {
    await t.createProject('noted');
    const drawn = sales().replace(' isExecutable="true"', '').replace(` ${C7}`, '');
    await put('noted', SALES, drawn);
    await asStoredBefore('noted');
    const asked = async () => {
      const { items } = await json<OpenQuestionPage>(
        t.asOwner(api('noted', '/open-questions?limit=200')),
      );
      return items.find((q) => q.kind === 'descriptive-model');
    };
    const question = await asked();
    await json(
      t.asOwner(api('noted', `/open-questions/${question?.id}/answers`), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: 'Bleibt eine Zeichnung.' }),
      }),
      201,
    );
    const answered = await asked();
    expect(answered?.answers).toHaveLength(1);
    expect(await t.useCases.readEmptyBoxes()).toMatchObject({ projects: 1, failed: [] });
    expect(await asked()).toEqual(answered);
  });
});
