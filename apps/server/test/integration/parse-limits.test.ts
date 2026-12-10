/**
 * The parse pool's limits over HTTP (owner decisions of 2026-12-08): a
 * document whose parse runs past the CPU time or memory limit of one file is
 * refused 422 `bpmn-invalid` with reason `too-complex`, one the request has
 * no CPU time for parsing left for with `budget-exhausted`, one whose parse
 * runs past the wall-clock backstop (its thread hardly got the CPU) with
 * `server-busy`, each with the step that was refused as `step`, on an
 * upload, an import (also as a dry run), an amendment and a PUT that
 * re-derives a model's amendments; the server goes on. An import or its dry run reports
 * a file whose amended head cannot be derived that way `failed`, as one
 * whose extraction is refused, and imports the others. One app parses with
 * the server's own workers (a real document past the CPU time), the others
 * with the stub worker (`test/support/parse-worker-stub.ts`), whose model
 * keys say which operation stalls or how much CPU time each takes.
 */
import { ImportResult, PutModelResult } from '@analyzr/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { poolAnalysis } from '../../src/analysis.ts';
import { PARSE_LIMITS, ParsePool } from '../../src/parse/pool.ts';
import { auftrag } from '../support/amend-fixtures.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { corpusFiles, importForm } from '../support/corpus.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';

const P = 'limits';
const API = `/api/v1/projects/${P}`;
const STUB = new URL('../support/parse-worker-stub.ts', import.meta.url);

let database: TestDatabase;
let pools: ParsePool[];
/** The server's workers, with 0.5 s of CPU time per task. */
let real: TestApp;
/** Stub workers (0.5 s of CPU time per task), the server's budget per request. */
let stub: TestApp;
/** The same stub workers, 0.5 s of CPU time for parsing per request. */
let tight: TestApp;
/** Stub workers with 5 s of CPU time per task: sets up what the others then refuse. */
let roomy: TestApp;
/**
 * Stub workers with a wall-clock backstop of 5 s, as on a machine too busy to
 * run them: a stub that waits a minute runs past it, a real parse of a small
 * model stays far below it even on a machine under load (0.3 s did not).
 */
let busy: TestApp;
/** The server's workers with the server's limits. */
let server: TestApp;

function newPool(options: { taskCpuMs: number; taskWallMs?: number; workerUrl?: URL }): ParsePool {
  const pool = new ParsePool({
    size: 2,
    taskWallMs: PARSE_LIMITS.taskWallMs,
    maxOldGenerationSizeMb: PARSE_LIMITS.maxOldGenerationSizeMb,
    maxYoungGenerationSizeMb: PARSE_LIMITS.maxYoungGenerationSizeMb,
    idleTimeoutMs: PARSE_LIMITS.idleTimeoutMs,
    ...options,
  });
  pools.push(pool);
  return pool;
}

beforeAll(async () => {
  database = await createTestDatabase();
  pools = [];
  real = startTestApp(database, { analysis: poolAnalysis(newPool({ taskCpuMs: 500 })) });
  const stubPool = newPool({ taskCpuMs: 500, workerUrl: STUB });
  stub = startTestApp(database, { analysis: poolAnalysis(stubPool) });
  tight = startTestApp(database, { analysis: poolAnalysis(stubPool), parseBudgetMs: 500 });
  roomy = startTestApp(database, {
    analysis: poolAnalysis(newPool({ taskCpuMs: 5_000, workerUrl: STUB })),
  });
  server = startTestApp(database, {
    analysis: poolAnalysis(newPool({ taskCpuMs: PARSE_LIMITS.taskCpuMs })),
  });
  busy = startTestApp(database, {
    analysis: poolAnalysis(newPool({ taskCpuMs: 5_000, taskWallMs: 5_000, workerUrl: STUB })),
  });
  await real.createProject(P);
});

afterAll(async () => {
  await Promise.all(pools.map((p) => p.close()));
  await database.drop();
});

const text = (s: string) => new TextEncoder().encode(s);

/** The remedy the detail of a refusal at `apply-amendments` names: a path without the web's action. */
const withdrawAll = (key: string, then = '') =>
  `withdraw all amendments of ${key} at once, which applies none (a human: POST …/models/{model}/amendments/withdrawal, \`analyzr amendments withdraw --model ${key} -p <project>\`, or „Alle Ergänzungen dieses Modells zurücknehmen“ in the web)${then}`;

/** 5 MiB of distinct attributes on one task: bpmn-moddle reads them one by one, for seconds. */
function manyAttributes(): string {
  const head =
    '<?xml version="1.0" encoding="UTF-8"?><definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d"><process id="p"><task id="t"';
  const tail = '/></process></definitions>';
  const room = 5 * 1024 * 1024 - head.length - tail.length;
  const names: string[] = [];
  for (let k = 0, len = 0; ; k++) {
    const a = ` _${k.toString(36)}=""`;
    if (len + a.length > room) break;
    names.push(a);
    len += a.length;
  }
  return head + names.join('') + tail;
}

/**
 * A Camunda Modeler export of a Camunda 8 process as large as the element
 * limit allows: a chain of service tasks, each with a job type and FEEL
 * input and output mappings (spaces in `source`, which names a reference
 * only of `bpmn:Relationship`), the diagram, and a call activity without a
 * target. `taskName` changes bytes elsewhere.
 */
function c8Export(taskName = 'prüfen'): string {
  const feel = [
    '=if order.total &gt; 100 then &#34;gold&#34; else &#34;standard&#34;',
    '={ &#34;id&#34;: order.id, &#34;items&#34;: order.items }',
    '=count(order.items) &gt; 0 and order.status = &#34;open&#34;',
  ];
  const tasks = 3_050;
  const body: string[] = [];
  const shapes: string[] = [];
  for (let i = 0; i < tasks; i++) {
    const from = i === 0 ? 'Start' : `Task_${i - 1}`;
    body.push(
      `<bpmn:serviceTask id="Task_${i}" name="Schritt ${i} ${taskName}">`,
      '  <bpmn:extensionElements>',
      `    <zeebe:taskDefinition type="order-step-${i % 50}" retries="3" />`,
      '    <zeebe:ioMapping>',
      ...feel.map((source, k) => `      <zeebe:input source="${source}" target="in${k}" />`),
      `      <zeebe:output source="=result.items[item.status = &#34;open&#34;]" target="out${i}" />`,
      '    </zeebe:ioMapping>',
      '  </bpmn:extensionElements>',
      `  <bpmn:incoming>Flow_${i}</bpmn:incoming>`,
      `  <bpmn:outgoing>Flow_${i + 1}</bpmn:outgoing>`,
      '</bpmn:serviceTask>',
      `<bpmn:sequenceFlow id="Flow_${i}" sourceRef="${from}" targetRef="Task_${i}" />`,
    );
    shapes.push(
      `<bpmndi:BPMNShape id="Task_${i}_di" bpmnElement="Task_${i}"><dc:Bounds x="${240 + i * 160}" y="80" width="100" height="80" /></bpmndi:BPMNShape>`,
      `<bpmndi:BPMNEdge id="Flow_${i}_di" bpmnElement="Flow_${i}"><di:waypoint x="${188 + i * 160}" y="120" /><di:waypoint x="${240 + i * 160}" y="120" /></bpmndi:BPMNEdge>`,
    );
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:zeebe="http://camunda.org/schema/zeebe/1.0" xmlns:modeler="http://camunda.org/schema/modeler/1.0" id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn" exporter="Camunda Modeler" exporterVersion="5.30.0" modeler:executionPlatform="Camunda Cloud" modeler:executionPlatformVersion="8.6.0">
  <bpmn:process id="Process_Order" name="Auftrag" isExecutable="true">
    <bpmn:startEvent id="Start" name="Auftrag eingegangen"><bpmn:outgoing>Flow_0</bpmn:outgoing></bpmn:startEvent>
${body.join('\n')}
    <bpmn:sequenceFlow id="Flow_${tasks}" sourceRef="Task_${tasks - 1}" targetRef="Call_Rechnung" />
    <bpmn:callActivity id="Call_Rechnung" name="Rechnung stellen"><bpmn:incoming>Flow_${tasks}</bpmn:incoming></bpmn:callActivity>
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram"><bpmndi:BPMNPlane id="Plane" bpmnElement="Process_Order">
${shapes.join('\n')}
  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>
`;
}

async function put(app: TestApp, key: string, xml: string): Promise<Response> {
  return app.putModel(P, key, xml);
}

async function created(app: TestApp, key: string, xml: string): Promise<PutModelResult> {
  const res = await put(app, key, xml);
  const body = await res.text();
  expect(res.status, body.slice(0, 600)).toBeLessThan(300);
  return PutModelResult.parse(JSON.parse(body));
}

async function amend(app: TestApp, modelId: string, items: unknown[]): Promise<Response> {
  const model = (await (await app.asOwner(`${API}/models/${modelId}`)).json()) as {
    headRev: number;
  };
  return app.asOwner(`${API}/models/${modelId}/amendments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'if-match': `"r${model.headRev}"` },
    body: JSON.stringify({ items }),
  });
}

async function headRev(app: TestApp, modelId: string): Promise<number> {
  const model = (await (await app.asOwner(`${API}/models/${modelId}`)).json()) as {
    headRev: number;
  };
  return model.headRev;
}

/** A model with a live amendment, set up where the stub's delays stay within the limits. */
async function amendedModel(key: string): Promise<{ id: string; headRev: number }> {
  const model = await created(roomy, key, auftrag());
  const added = await amend(roomy, model.model.id, [
    { elementId: 'Call_Rechnung', op: 'call-target', after: 'Process_Rechnung' },
  ]);
  expect(added.status, await added.clone().text()).toBe(201);
  return { id: model.model.id, headRev: await headRev(roomy, model.model.id) };
}

async function imported(
  app: TestApp,
  files: { path: string; bytes: Uint8Array }[],
  dryRun = false,
) {
  const res = await app.asOwner(`${API}/imports${dryRun ? '?dryRun=true' : ''}`, {
    method: 'POST',
    body: importForm(files),
  });
  expect(res.status, (await res.clone().text()).slice(0, 600)).toBe(200);
  return ImportResult.parse(await res.json()).files;
}

describe("the server's workers past the CPU time of one file", () => {
  it('refuse an upload 422 bpmn-invalid too-complex, and read the next one', async () => {
    const started = performance.now();
    const res = await put(real, 'evil/many-attributes', manyAttributes());
    expect(performance.now() - started).toBeLessThan(10_000);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      code: 'bpmn-invalid',
      reason: 'too-complex',
      step: 'read-upload',
      detail: 'reading the BPMN took more than the 0.5 s of CPU time one file may take',
    });
    const [file] = await corpusFiles('nordwind-handel');
    const ok = await put(real, 'fine/first', new TextDecoder().decode(file!.bytes));
    expect(ok.status).toBe(201);
  });

  it('refuse that file of an import, and import the others', async () => {
    const files = (await corpusFiles('nordwind-handel')).slice(0, 2);
    const outcomes = await imported(real, [
      { path: 'evil/import.bpmn', bytes: text(manyAttributes()) },
      ...files.map((f) => ({ path: `imported/${f.path}`, bytes: f.bytes })),
    ]);
    expect(outcomes.map((o) => [o.modelKey, o.outcome, o.problem?.['reason'] ?? null])).toEqual([
      ['evil/import', 'failed', 'too-complex'],
      [`imported/${files[0]!.key}`, 'created', null],
      [`imported/${files[1]!.key}`, 'created', null],
    ]);
    expect(outcomes[0]?.problem).toMatchObject({
      code: 'bpmn-invalid',
      status: 422,
      step: 'read-upload',
    });
  });
});

describe("the server's workers with the server's limits", () => {
  it('read, amend and re-derive a Camunda 8 export as large as the element limit allows, FEEL mappings included', async () => {
    const xml = c8Export();
    expect(new TextEncoder().encode(xml).length).toBeLessThan(5 * 1024 * 1024);
    expect((xml.match(/<[A-Za-z]/g) ?? []).length).toBeGreaterThan(48_000);
    const model = await created(server, 'c8/feel', xml);
    expect(model.outcome).toBe('created');
    const added = await amend(server, model.model.id, [
      { elementId: 'Call_Rechnung', op: 'call-target', after: 'Process_Rechnung' },
    ]);
    expect(added.status, (await added.clone().text()).slice(0, 600)).toBe(201);
    // a change elsewhere re-derives the amended head from the uploaded bytes
    const again = await created(server, 'c8/feel', c8Export('genau prüfen'));
    expect(again.outcome).toBe('revised');
    expect(again.amendments).toMatchObject({ applied: { count: 1 } });
  }, 120_000);
});

describe('a parse past a limit', () => {
  it('refuses an amendment 422 too-complex where applying it runs past the CPU time of one file', async () => {
    const model = await created(stub, 'amend/stall-on-amend', auftrag());
    const res = await amend(stub, model.model.id, [
      { elementId: 'Call_Rechnung', op: 'call-target', after: 'Process_Rechnung' },
    ]);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      code: 'bpmn-invalid',
      reason: 'too-complex',
      step: 'apply-amendments',
      detail:
        'applying the live amendments of amend/stall-on-amend to its stored bytes was refused: ' +
        'reading the BPMN took more than the 0.5 s of CPU time one file may take; ' +
        withdrawAll('amend/stall-on-amend'),
    });
  });

  it('refuses an upload 422 server-busy where its parse runs past the wall-clock backstop, and reads the next one', async () => {
    const res = await put(busy, 'busy/wait-60000', auftrag());
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      code: 'bpmn-invalid',
      reason: 'server-busy',
      step: 'read-upload',
      detail:
        'the server was too busy to read the BPMN within the 5 s of wall-clock time one file may wait for a worker and take',
    });
    expect((await put(busy, 'busy/fine', auftrag())).status).toBe(201);
  });

  it('refuses an amendment 422 server-busy where applying it runs past the wall-clock backstop', async () => {
    const model = await created(stub, 'amend/wait-60000-on-amend', auftrag());
    const res = await amend(busy, model.model.id, [
      { elementId: 'Call_Rechnung', op: 'call-target', after: 'Process_Rechnung' },
    ]);
    expect(res.status).toBe(422);
    const problem = (await res.json()) as { detail: string };
    expect(problem).toMatchObject({
      code: 'bpmn-invalid',
      reason: 'server-busy',
      step: 'apply-amendments',
    });
    // a busy server refuses nothing for good: no withdrawal advised
    expect(problem.detail).not.toContain('withdraw');
  });

  it("refuses a PUT that re-derives a model's amendments 422 budget-exhausted past the request's budget", async () => {
    // each parse takes 0.17 s of CPU time and a little more: the PUT
    // extracts, reads the amendable document and applies the amendment, the
    // third past the 0.5 s of the request (with 0.15 s to spare for a
    // worker's first parse)
    const model = await created(stub, 'derive/cpu-170', auftrag());
    const added = await amend(stub, model.model.id, [
      { elementId: 'Call_Rechnung', op: 'call-target', after: 'Process_Rechnung' },
    ]);
    expect(added.status, await added.clone().text()).toBe(201);
    const res = await put(tight, 'derive/cpu-170', auftrag({ taskName: 'Auftrag genau prüfen' }));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      code: 'bpmn-invalid',
      reason: 'budget-exhausted',
      step: 'apply-amendments',
      // the request's budget, not the amendments: no withdrawal advised (a smaller import ends it)
      detail:
        'applying the live amendments of derive/cpu-170 to its uploaded bytes was refused: ' +
        'this request has spent the 0.5 s of CPU time it may take to read BPMN',
    });
    // with the server's budget the same PUT goes through
    const again = await put(stub, 'derive/cpu-170', auftrag({ taskName: 'Auftrag genau prüfen' }));
    expect(again.status, await again.clone().text()).toBe(200);
  });

  it.each([false, true])(
    "refuses the files of an import past the request's budget 422 budget-exhausted (dry run %s)",
    async (dryRun) => {
      const files = ['a', 'b', 'c', 'd'].map((dir) => ({
        path: `budget-${String(dryRun)}/${dir}/cpu-200.bpmn`,
        bytes: text(auftrag()),
      }));
      const outcomes = await imported(tight, files, dryRun);
      const refused = outcomes.filter((o) => o.outcome === 'failed');
      // 0.2 s of CPU time each, 0.5 s in all: two files at most
      expect(refused.length).toBeGreaterThanOrEqual(2);
      for (const o of refused)
        expect(o.problem).toMatchObject({ code: 'bpmn-invalid', reason: 'budget-exhausted' });
      expect(outcomes.filter((o) => o.outcome === 'created')).toHaveLength(4 - refused.length);
    },
  );

  it.each([false, true])(
    "reports an imported file failed too-complex where deriving its model's amended head from it runs past the CPU time of one file, and imports the others (dry run %s)",
    async (dryRun) => {
      // extracting the file and reading it for amendments are quick, applying them is not
      const key = `derive-import-${String(dryRun)}/cpu-700-on-amend`;
      const model = await amendedModel(key);
      const outcomes = await imported(
        stub,
        [
          { path: `${key}.bpmn`, bytes: text(auftrag({ taskName: 'Auftrag genau prüfen' })) },
          { path: `derive-import-${String(dryRun)}/fine.bpmn`, bytes: text(auftrag()) },
        ],
        dryRun,
      );
      expect(outcomes.map((o) => [o.modelKey, o.outcome])).toEqual([
        [key, 'failed'],
        [`derive-import-${String(dryRun)}/fine`, 'created'],
      ]);
      expect(outcomes[0]?.problem).toMatchObject({
        code: 'bpmn-invalid',
        status: 422,
        reason: 'too-complex',
        step: 'apply-amendments',
        detail: `applying the live amendments of ${key} to its uploaded bytes was refused: reading the BPMN took more than the 0.5 s of CPU time one file may take; ${withdrawAll(key, ', then import the file again')}`,
      });
      // nothing of the refused file is written
      expect(await headRev(stub, model.id)).toBe(model.headRev);
    },
  );

  it.each([false, true])(
    "reports an imported file failed budget-exhausted where deriving its model's amended head runs past the request's budget, and imports the others (dry run %s)",
    async (dryRun) => {
      // each parse of the file takes 0.17 s of CPU time and a little more:
      // extracting it and reading it for amendments leave less than applying
      // them takes, with 0.15 s to spare for a worker's first parses, which
      // take longer while it compiles (up to 0.1 s on a busy machine)
      const key = `derive-budget-${String(dryRun)}/cpu-170`;
      const model = await amendedModel(key);
      const outcomes = await imported(
        tight,
        [
          { path: `derive-budget-${String(dryRun)}/fine.bpmn`, bytes: text(auftrag()) },
          { path: `${key}.bpmn`, bytes: text(auftrag({ taskName: 'Auftrag genau prüfen' })) },
        ],
        dryRun,
      );
      expect(outcomes.map((o) => [o.modelKey, o.outcome])).toEqual([
        [`derive-budget-${String(dryRun)}/fine`, 'created'],
        [key, 'failed'],
      ]);
      expect(outcomes[1]?.problem).toMatchObject({
        code: 'bpmn-invalid',
        status: 422,
        reason: 'budget-exhausted',
        step: 'apply-amendments',
        // fewer files at once end it, not withdrawing the amendments: no withdrawal advised
        detail: `applying the live amendments of ${key} to its uploaded bytes was refused: this request has spent the 0.5 s of CPU time it may take to read BPMN`,
      });
      expect(await headRev(stub, model.id)).toBe(model.headRev);
    },
  );

  it('leaves a normal upload as it was', async () => {
    const [file] = await corpusFiles('nordwind-handel');
    const res = await put(tight, 'fine/second', new TextDecoder().decode(file!.bytes));
    expect(res.status).toBe(201);
    expect(PutModelResult.parse(await res.json()).outcome).toBe('created');
  });
});
