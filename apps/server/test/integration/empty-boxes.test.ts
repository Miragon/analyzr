/**
 * The names of empty pools and subprocesses (M6 §3.12), against real
 * PostgreSQL with the real libraries: an upload stores them beside the facts;
 * what an older version stored is read again when the server starts
 * (`readEmptyBoxes`), which adds the names and moves nothing else, neither a
 * judgement or answer nor what a claim shows. Whoever reads the open questions
 * sees the names, agents too.
 */
import type {
  AgentScope,
  AmendModelResult,
  EmptyBox,
  Model,
  OpenQuestion,
  OpenQuestionActionBody,
  OpenQuestionActionResult,
  OpenQuestionPage,
  PutModelResult,
  RevisionFacts,
  RevisionPage,
} from '@analyzr/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { libraryAnalysis } from '../../src/analysis.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import { mcpCaller } from '../support/mcp.ts';
import { C7, DEFS } from '../support/open-questions-synthetic.ts';
import { asAgent, claim, item, submission, submit } from '../support/pipeline.ts';

const SALES = 'vertrieb/verkauf';
const DUNNING = 'finanzen/mahnwesen';
const CUSTOMER = `${SALES}#Pool_Kunde`;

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
    ref: `${SALES}#Sub_Mahnung`,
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
const SCOPES: AgentScope[] = ['analyzr:read', 'analyzr:propose'];
const NAMELESS = 'Pool in „Vertrieb“';
const NAMED = 'Pool „Kunde“ in „Vertrieb“';

let database: TestDatabase;
let t: TestApp;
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
  await database.db.execute(sql`UPDATE model_revision SET empty_boxes = '[]'
    WHERE empty_boxes IS NULL`);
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

/** What the version before the column left: revisions nobody read for their boxes. */
async function asStoredBefore(...keys: string[]): Promise<void> {
  for (const key of keys) {
    await database.db.execute(sql`UPDATE model_revision SET empty_boxes = NULL
      WHERE project_id = (SELECT id FROM project WHERE key = ${key})`);
  }
}

const boxesOf = async (key: string, model: Model, revisionId = model.headRevisionId) =>
  (
    await json<RevisionFacts>(
      t.asOwner(api(key, `/models/${model.id}/revisions/${revisionId}/facts`)),
    )
  ).emptyBoxes;

async function poolQuestion(key: string): Promise<OpenQuestion> {
  const { items } = await json<OpenQuestionPage>(t.asOwner(api(key, '/open-questions?limit=200')));
  const found = items.filter((q) => q.kind === 'black-box-partner');
  expect(found).toHaveLength(1);
  return found[0] as OpenQuestion;
}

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
      sql.raw(`SELECT (to_jsonb(x) - 'empty_boxes' - 'last_seq')::text AS row FROM "${table}" x
        ORDER BY 1`),
    );
    out[table] = rows.map((r) => r.row);
  }
  return out;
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

  it('shows a claim nothing of the names', async () => {
    for (const key of ['shown-new', 'shown-old']) {
      await project(key);
      if (key === 'shown-old') await asStoredBefore(key);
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
        .map((c) => JSON.stringify(c.input))
        .sort()
        .map((text) => text.replaceAll(/[a-z]{3}_[0-9A-Z]{26}/g, 'id').replaceAll(key, 'project'))
        .map((text) => text.replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'time'));
    };
    const claimed = await shown('shown-new');
    expect(claimed).toEqual(await shown('shown-old'));
    expect(claimed.join()).toContain('Privatkunden.');
    expect(claimed.join()).not.toMatch(/Sub_Mahnung|„Kunde“|"Kunde"/);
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

  it('is linked from its process, once a person says yes', async () => {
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
          from: `${SALES}#Process_Verkauf`,
          to: `${DUNNING}#Process_Mahnwesen`,
        },
      },
    ]);
    expect(await sameName('yes')).toEqual([]);
    // Agents see the relation and why a person made it, nothing of the subprocess.
    const agent = asAgent(t, (await t.createToken('yes', SCOPES)).secret);
    const claimed = JSON.stringify(await claim(agent, { projectId: 'yes', max: 2 }));
    expect(claimed).toContain('Aus „Offene Fragen“: Das Modell verweist auf diesen Prozess.');
    expect(claimed).not.toMatch(/Sub_Mahnung|eilprozess|genauso/);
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

  it('is answered by a no, which is taken back and never reaches an agent', async () => {
    await project('no');
    const [q] = await sameName('no');
    if (!q) throw new Error('not asked');
    const { answer } = await act('no', q, { type: 'outside' });
    expect(answer).toMatchObject({ role: 'outside-mark' });
    expect(await sameName('no')).toEqual([]);
    expect(await sameName('no', 'answered')).toMatchObject([
      { id: q.id, agentsNever: true, actions: q.actions },
    ]);
    const agent = asAgent(t, (await t.createToken('no', SCOPES)).secret);
    const claimed = await claim(agent, { projectId: 'no', max: 2 });
    expect(claimed).toHaveLength(2);
    expect(JSON.stringify(claimed)).not.toMatch(/Sub_Mahnung|outside-landscape|Teilprozess/);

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
  it('are read once for the names; nothing judged, answered or queued moves', async () => {
    const model = await project('before');
    await project('other');
    const agent = asAgent(t, (await t.createToken('before', SCOPES)).secret);
    for (const c of await claim(agent, { projectId: 'before', max: 2 })) {
      await submit(
        agent,
        c.taskId,
        submission(c, c.modelKey === SALES ? [item(TRIGGER.type, TRIGGER.from, TRIGGER.to)] : []),
      );
    }
    await asStoredBefore('before', 'other');
    expect(await boxesOf('before', model)).toBeNull();
    const question = await poolQuestion('before');
    expect(question.subjectLabel).toBe(NAMELESS);
    const stored = await rows();

    expect(await t.useCases.readEmptyBoxes()).toEqual({ revisions: 4, projects: 2, failed: [] });

    const after = await rows();
    const read = (row: string) => row.includes('project.empty_boxes_read');
    expect(after.event?.filter(read)).toHaveLength(2);
    expect({ ...after, event: after.event?.filter((row) => !read(row)) }).toEqual(stored);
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
    await asStoredBefore('broken', 'next');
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
});
