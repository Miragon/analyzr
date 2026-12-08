/**
 * The parse pool's limits over HTTP (owner decision of 2026-12-08): a
 * document whose parse runs past the time or memory limit of one file is
 * refused 422 `bpmn-invalid` with reason `too-complex`, one the request has
 * no parse time left for with `budget-exhausted`, on an upload, an import
 * (also as a dry run), an amendment and a PUT that re-derives a model's
 * amendments; the server goes on. One app parses with the server's own
 * workers (a real document past the time limit), the others with the stub
 * worker (`test/support/parse-worker-stub.ts`), whose model keys say which
 * operation stalls or how long each takes.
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
/** The server's workers, with a time limit of 0.5 s. */
let real: TestApp;
/** Stub workers (0.5 s per task), the server's budget per request. */
let stub: TestApp;
/** The same stub workers, 0.5 s of parsing per request. */
let tight: TestApp;

function newPool(options: { taskTimeoutMs: number; workerUrl?: URL }): ParsePool {
  const pool = new ParsePool({
    size: 2,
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
  real = startTestApp(database, { analysis: poolAnalysis(newPool({ taskTimeoutMs: 500 })) });
  const stubPool = newPool({ taskTimeoutMs: 500, workerUrl: STUB });
  stub = startTestApp(database, { analysis: poolAnalysis(stubPool) });
  tight = startTestApp(database, { analysis: poolAnalysis(stubPool), parseBudgetMs: 500 });
  await real.createProject(P);
});

afterAll(async () => {
  await Promise.all(pools.map((p) => p.close()));
  await database.drop();
});

const text = (s: string) => new TextEncoder().encode(s);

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

describe("the server's workers past the time limit of one file", () => {
  it('refuse an upload 422 bpmn-invalid too-complex, and read the next one', async () => {
    const started = performance.now();
    const res = await put(real, 'evil/many-attributes', manyAttributes());
    expect(performance.now() - started).toBeLessThan(10_000);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      code: 'bpmn-invalid',
      reason: 'too-complex',
      detail: 'reading the BPMN took longer than the 0.5 s one file may take',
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
    expect(outcomes[0]?.problem).toMatchObject({ code: 'bpmn-invalid', status: 422 });
  });
});

describe('a parse past a limit', () => {
  it('refuses an amendment 422 too-complex where applying it runs past the time limit', async () => {
    const model = await created(stub, 'amend/stall-on-amend', auftrag());
    const res = await amend(stub, model.model.id, [
      { elementId: 'Call_Rechnung', op: 'call-target', after: 'Process_Rechnung' },
    ]);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: 'bpmn-invalid', reason: 'too-complex' });
  });

  it("refuses a PUT that re-derives a model's amendments 422 budget-exhausted past the request's budget", async () => {
    // each parse takes 0.2 s: the PUT extracts, reads the amendable document
    // and applies the amendment, the third past the 0.5 s of the request
    const model = await created(stub, 'derive/sleep-200', auftrag());
    const added = await amend(stub, model.model.id, [
      { elementId: 'Call_Rechnung', op: 'call-target', after: 'Process_Rechnung' },
    ]);
    expect(added.status, await added.clone().text()).toBe(201);
    const res = await put(tight, 'derive/sleep-200', auftrag({ taskName: 'Auftrag genau prüfen' }));
    expect(res.status).toBe(422);
    const problem = (await res.json()) as { code: string; reason: string; detail: string };
    expect(problem).toMatchObject({ code: 'bpmn-invalid', reason: 'budget-exhausted' });
    expect(problem.detail).toContain('this request has spent the 0.5 s it may take to read BPMN');
    // with the server's budget the same PUT goes through
    const again = await put(
      stub,
      'derive/sleep-200',
      auftrag({ taskName: 'Auftrag genau prüfen' }),
    );
    expect(again.status, await again.clone().text()).toBe(200);
  });

  it.each([false, true])(
    "refuses the files of an import past the request's budget 422 budget-exhausted (dry run %s)",
    async (dryRun) => {
      const files = ['a', 'b', 'c', 'd'].map((dir) => ({
        path: `budget-${String(dryRun)}/${dir}/sleep-200.bpmn`,
        bytes: text(auftrag()),
      }));
      const outcomes = await imported(tight, files, dryRun);
      const refused = outcomes.filter((o) => o.outcome === 'failed');
      // 0.2 s each, 0.5 s in all: two files at most
      expect(refused.length).toBeGreaterThanOrEqual(2);
      for (const o of refused)
        expect(o.problem).toMatchObject({ code: 'bpmn-invalid', reason: 'budget-exhausted' });
      expect(outcomes.filter((o) => o.outcome === 'created')).toHaveLength(4 - refused.length);
    },
  );

  it('leaves a normal upload as it was', async () => {
    const [file] = await corpusFiles('nordwind-handel');
    const res = await put(tight, 'fine/second', new TextDecoder().decode(file!.bytes));
    expect(res.status).toBe(201);
    expect(PutModelResult.parse(await res.json()).outcome).toBe('created');
  });
});
