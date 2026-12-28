/**
 * The request limits of owner decision 39 („Anfragegrenzen“) end to end, with
 * a real PostgreSQL. Each test but the change list's fails on the server before it:
 * - BPMN is read outside the transaction: a withdrawal reading BPMN holds no
 *   project lock (another write of the project goes through), dry runs
 *   waiting for their parse hold no database connection, and where the
 *   amendments change while a withdrawal or a PUT reads, it reads once more,
 *   and at a second change answers 409 `conflict` writing nothing; the change
 *   list reads each head once, before its transaction (on `main` it read them
 *   inside, the branch's first version ran its transaction once per model);
 * - one caller's fourth parse-heavy request answers 429 with `Retry-After`
 *   while a second caller is served;
 * - with the parse pool's workers (the stub worker): a full queue answers 503
 *   `server-busy` with `Retry-After`, a file whose wait and parse ran past the
 *   deadline is refused, and a request whose client went away while queued
 *   costs no parse and writes nothing;
 * - an import past 50 files is refused before the rest of its body is read;
 * - blind review 17 and the owner's answers of 2026-12-10 („Nur echtes
 *   Parsen zählen“, „Limit nach Kapazität“), each failing on `bc09a33` but the
 *   second replacement's 409 and the import's `revised` (they pin mutants M02
 *   and M08): the 20 fields of one question load at once with one parse; a
 *   read route takes a slot only where it parses itself; another demo visitor
 *   is served while one visitor's views are read; a read and a dry run read
 *   again where a write would answer 409; a withdrawal whose uploaded bytes
 *   were replaced once is derived once more; with one worker and its queue of
 *   two a caller's third request answers 429 and another caller is served.
 */
import {
  AmendModelResult,
  WithdrawAmendmentsResult,
  type ModelAmendmentId,
} from '@analyzr/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { libraryAnalysis, poolAnalysis } from '../../src/analysis.ts';
import type { AnalysisPort } from '../../src/domain/ports.ts';
import { ParsePool } from '../../src/parse/pool.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';

const DEFS =
  'xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" targetNamespace="http://example.org/bpmn"';

/** A process with four unnamed end events, each an open question an amendment may answer. */
function ends(task = 'Prüfen'): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${DEFS} id="Defs_Grenzen">
  <bpmn:process id="Process_Grenzen" name="Grenzen" isExecutable="true">
    <bpmn:documentation>Prüft Grenzen.</bpmn:documentation>
    <bpmn:startEvent id="Start_1" name="Begonnen" />
    <bpmn:task id="Task_1" name="${task}" />
    <bpmn:endEvent id="End_1" />
    <bpmn:endEvent id="End_2" />
    <bpmn:endEvent id="End_3" />
    <bpmn:endEvent id="End_4" />
  </bpmn:process>
</bpmn:definitions>
`;
}

/** A small model of its own. */
function other(id: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${DEFS} id="Defs_${id}">
  <bpmn:process id="Process_${id}" name="Anderes ${id}" isExecutable="true">
    <bpmn:documentation>Etwas anderes.</bpmn:documentation>
    <bpmn:startEvent id="Start_${id}" name="Begonnen" />
    <bpmn:endEvent id="End_${id}" name="Beendet" />
  </bpmn:process>
</bpmn:definitions>
`;
}

type ParseOp = 'extract' | 'amend' | 'readAmendable';

interface Gate {
  matches: (op: ParseOp, modelKey: string, xml: Uint8Array, amendments: unknown) => boolean;
  started: () => void;
  release: Promise<void>;
}

/** Gates on parses: the first parse a gate matches waits for its release (each gate once). */
const gates: Gate[] = [];
/** Every parse, as `<op> <model key>`, in order. */
const parses: string[] = [];

/** A gate; `started` resolves once a parse waits at it. */
function gate(matches: Gate['matches']): { started: Promise<void>; release: () => void } {
  let started!: () => void;
  let release!: () => void;
  const startedP = new Promise<void>((resolve) => (started = resolve));
  gates.push({ matches, started, release: new Promise<void>((resolve) => (release = resolve)) });
  return { started: startedP, release };
}

async function pass(op: ParseOp, modelKey: string, xml: Uint8Array, amendments?: unknown) {
  parses.push(`${op} ${modelKey}`);
  const at = gates.findIndex((g) => g.matches(op, modelKey, xml, amendments));
  if (at < 0) return;
  const [g] = gates.splice(at, 1);
  g?.started();
  await g?.release;
}

const gated: AnalysisPort = {
  ...libraryAnalysis,
  async extract(xml, modelKey) {
    await pass('extract', modelKey, xml);
    return libraryAnalysis.extract(xml, modelKey);
  },
  async amend(xml, amendments, modelKey) {
    await pass('amend', modelKey, xml, amendments);
    return libraryAnalysis.amend(xml, amendments, modelKey);
  },
  async readAmendable(xml, modelKey) {
    await pass('readAmendable', modelKey, xml);
    return libraryAnalysis.readAmendable(xml, modelKey);
  },
};

const text = (xml: Uint8Array) => new TextDecoder().decode(xml);
const elementsOf = (amendments: unknown) =>
  (amendments as { elementId: string }[]).map((a) => a.elementId);

/** Resolves to `timeout` unless `promise` settles within `ms`. */
function within<T>(promise: Promise<T>, ms: number): Promise<T | 'timeout'> {
  return Promise.race([
    promise,
    new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), ms).unref()),
  ]);
}

let database: TestDatabase;
let t: TestApp;

beforeAll(async () => {
  database = await createTestDatabase();
}, 120_000);

afterAll(async () => {
  await database?.drop();
});

describe('BPMN read outside the transaction (owner decision 39)', { timeout: 60_000 }, () => {
  const P = 'aussen';
  const API = `/api/v1/projects/${P}`;
  const KEY = 'grenzen/ende';
  let modelId = '';

  beforeAll(async () => {
    t = startTestApp(database, { analysis: gated, callerLimit: 10 });
    await t.createProject(P, 'Außerhalb');
    const res = await t.putModel(P, KEY, ends());
    expect(res.status).toBe(201);
    modelId = ((await res.json()) as { model: { id: string } }).model.id;
  });

  async function headRev(): Promise<number> {
    const res = await t.asOwner(`${API}/models/${modelId}`);
    return ((await res.json()) as { headRev: number }).headRev;
  }

  async function amend(elementId: string, name: string, dryRun = false) {
    const res = await t.asOwner(
      `${API}/models/${modelId}/amendments${dryRun ? '?dryRun=true' : ''}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'if-match': `"r${await headRev()}"` },
        body: JSON.stringify({ items: [{ elementId, op: 'event-name', after: name }] }),
      },
    );
    const body = await res.json();
    expect(res.status, JSON.stringify(body).slice(0, 600)).toBe(dryRun ? 200 : 201);
    return AmendModelResult.parse(body);
  }

  async function idOf(elementId: string): Promise<ModelAmendmentId> {
    const res = await t.asOwner(`${API}/amendments?modelKey=${KEY}`);
    const items = (
      (await res.json()) as {
        items: { id: ModelAmendmentId; elementId: string; withdrawal: unknown }[];
      }
    ).items;
    const live = items.find((a) => a.elementId === elementId && a.withdrawal === null);
    if (!live) throw new Error(`no live amendment of ${elementId}`);
    return live.id;
  }

  function withdraw(id: ModelAmendmentId) {
    return t.asOwner(`${API}/amendments/${id}/withdrawal`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
  }

  async function headLabels(): Promise<Record<string, string>> {
    const model = (await (await t.asOwner(`${API}/models/${modelId}`)).json()) as {
      headRevisionId: string;
    };
    const res = await t.asOwner(`${API}/models/${modelId}/revisions/${model.headRevisionId}/facts`);
    const facts = ((await res.json()) as { facts: { elementId: string; label: string }[] }).facts;
    return Object.fromEntries(
      facts
        .filter((f) => f.elementId.startsWith('End_') || f.elementId === 'Task_1')
        .map((f) => [f.elementId, f.label]),
    );
  }

  async function withdrawAll(): Promise<void> {
    const res = await t.asOwner(`${API}/models/${modelId}/amendments/withdrawal`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect([200, 201]).toContain(res.status);
  }

  afterEach(async () => {
    gates.splice(0);
    await withdrawAll();
  });

  it('holds no project lock while a withdrawal reads BPMN: another write of the project goes through', async () => {
    await amend('End_1', 'Erstes Ende');
    await amend('End_2', 'Zweites Ende');
    const first = await idOf('End_1');
    // the withdrawal derives the head with End_2 alone; its parse waits
    const slow = gate(
      (op, key, _xml, amendments) =>
        op === 'amend' && key === KEY && !elementsOf(amendments).includes('End_1'),
    );
    const withdrawing = withdraw(first);
    await slow.started;
    try {
      // a write of the same project meanwhile: it waits for no lock
      const put = await within(t.putModel(P, 'grenzen/anderes', other('A')), 5_000);
      expect(put === 'timeout' ? 'timeout' : put.status).toBe(201);
    } finally {
      slow.release();
    }
    const res = await withdrawing;
    expect(res.status).toBe(201);
    expect(WithdrawAmendmentsResult.parse(await res.json()).result).toBe('withdrawn');
    expect(await headLabels()).toMatchObject({ End_1: '', End_2: 'Zweites Ende' });
  });

  it('holds no database connection while dry runs wait for their parse', async () => {
    // each dry run derives a head of its own (the reading of the stored bytes they share)
    const ids = ['End_1', 'End_2', 'End_3', 'End_4'];
    const waiting = ids.map((id) =>
      gate((op, key, _x, a) => op === 'amend' && key === KEY && elementsOf(a).includes(id)),
    );
    const runs = ids.map((id) => amend(id, `Ende ${id}`, true));
    try {
      await Promise.all(waiting.map((w) => w.started));
      // four dry runs wait for BPMN to be read: none holds a connection meanwhile
      expect(database.pool.totalCount - database.pool.idleCount).toBe(0);
    } finally {
      for (const w of waiting) w.release();
    }
    for (const run of await Promise.all(runs))
      expect(run).toMatchObject({ dryRun: true, outcome: 'recorded' });
  });

  it('reads once more where the amendments changed while a withdrawal read, and answers 409 at a second change', async () => {
    await amend('End_1', 'Erstes Ende');
    await amend('End_2', 'Zweites Ende');
    const withdrawn = (amendments: unknown) => !elementsOf(amendments).includes('End_1');
    // once: a third amendment comes while the withdrawal derives; it derives again with it
    const once = gate((op, key, _x, a) => op === 'amend' && key === KEY && withdrawn(a));
    const withdrawing = withdraw(await idOf('End_1'));
    await once.started;
    await amend('End_3', 'Drittes Ende');
    once.release();
    const res = await withdrawing;
    expect(res.status).toBe(201);
    expect(await headLabels()).toMatchObject({
      End_1: '',
      End_2: 'Zweites Ende',
      End_3: 'Drittes Ende',
    });
    // twice: 409, and nothing of the withdrawal is written (End_3 named anew after End_1: the
    // set the withdrawal derives is one no request read before, so no parse of it is kept)
    await amend('End_1', 'Erstes Ende');
    await amend('End_3', 'Drittes Ende, neu');
    const first = gate((op, key, _x, a) => op === 'amend' && key === KEY && withdrawn(a));
    const second = gate((op, key, _x, a) => op === 'amend' && key === KEY && withdrawn(a));
    const refused = withdraw(await idOf('End_1'));
    await first.started;
    await amend('End_4', 'Viertes Ende');
    first.release();
    await second.started;
    const amendments = (await (await t.asOwner(`${API}/amendments?modelKey=${KEY}`)).json()) as {
      items: { elementId: string; withdrawal: unknown }[];
    };
    // the withdrawal's runs wrote nothing so far
    expect(
      amendments.items.find((a) => a.elementId === 'End_1' && a.withdrawal === null),
    ).toBeDefined();
    // a second change while it derives again (a set it never derived: one it did is found)
    const out = await withdraw(await idOf('End_2'));
    expect(out.status).toBe(201);
    second.release();
    const conflict = await refused;
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ code: 'conflict' });
    // End_1 still live: nothing of the refused withdrawal was written
    await expect(idOf('End_1')).resolves.toBeDefined();
    expect(await headLabels()).toMatchObject({
      End_1: 'Erstes Ende',
      End_2: '',
      End_3: 'Drittes Ende, neu',
      End_4: 'Viertes Ende',
    });
  });

  it('reads an upload once more where the amendments changed meanwhile, and answers 409 at a second change', async () => {
    await amend('End_1', 'Erstes Ende');
    const upload = (xml: Uint8Array) => text(xml).includes('Sorgfältig prüfen');
    const once = gate((op, key, xml) => op === 'amend' && key === KEY && upload(xml));
    const putting = t.putModel(P, KEY, ends('Sorgfältig prüfen'));
    await once.started;
    await amend('End_2', 'Zweites Ende');
    once.release();
    const res = await putting;
    expect(res.status).toBe(200);
    expect(await headLabels()).toMatchObject({
      Task_1: 'Sorgfältig prüfen',
      End_1: 'Erstes Ende',
      End_2: 'Zweites Ende',
    });
    // twice: 409, the head stays
    const first = gate(
      (op, key, xml) => op === 'amend' && key === KEY && text(xml).includes('Genau'),
    );
    const second = gate(
      (op, key, xml) => op === 'amend' && key === KEY && text(xml).includes('Genau'),
    );
    const refused = t.putModel(P, KEY, ends('Genau prüfen'));
    await first.started;
    await amend('End_3', 'Drittes Ende');
    first.release();
    await second.started;
    await amend('End_4', 'Viertes Ende');
    second.release();
    const conflict = await refused;
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ code: 'conflict' });
    expect((await headLabels()).Task_1).toBe('Sorgfältig prüfen');
  });

  it('reads the heads of a change list once each, before its transaction, however many models it names', async () => {
    const L = 'liste';
    await t.createProject(L, 'Liste');
    const waits = (i: number) => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions ${DEFS} id="Defs_N${i}">
  <bpmn:message id="Message_${i}" />
  <bpmn:process id="Process_N${i}" name="Nachricht ${i}" isExecutable="true">
    <bpmn:documentation>Wartet.</bpmn:documentation>
    <bpmn:startEvent id="Start_${i}" name="Begonnen" />
    <bpmn:receiveTask id="Task_${i}" name="Warten" messageRef="Message_${i}" />
    <bpmn:endEvent id="End_${i}" name="Beendet" />
  </bpmn:process>
</bpmn:definitions>
`;
    // more models than a transaction may run again (a parse inside it would end it each time)
    const count = 14;
    for (let i = 1; i <= count; i++) {
      const put = await t.putModel(L, `liste/m${i}`, waits(i));
      expect(put.status).toBe(201);
      const { model } = (await put.json()) as { model: { id: string } };
      const res = await t.asOwner(`/api/v1/projects/${L}/models/${model.id}/amendments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'if-match': '"r1"' },
        body: JSON.stringify({
          items: [{ elementId: `Task_${i}`, op: 'message-name', after: `Nachricht ${i}` }],
        }),
      });
      expect(res.status).toBe(201);
    }
    parses.splice(0);
    const res = await t.asOwner(`/api/v1/projects/${L}/amendments/export?format=markdown`);
    expect(res.status).toBe(200);
    const md = await res.text();
    for (let i = 1; i <= count; i++) expect(md).toContain(`Nachricht ${i}`);
    // each amended head read once, outside the transaction
    expect(parses.filter((p) => p.startsWith('readAmendable ')).toSorted()).toEqual(
      Array.from({ length: count }, (_, i) => `readAmendable liste/m${i + 1}`).toSorted(),
    );
  });

  it('derives a withdrawal once more where the uploaded bytes were replaced while it read, and answers 409 at a second replacement (blind review 17)', async () => {
    const withdrawn = (amendments: unknown) => !elementsOf(amendments).includes('End_1');
    const from = (task: string) => (xml: Uint8Array) => text(xml).includes(`name="${task}"`);
    try {
      // the bytes the model was uploaded with, and labels no test read before (what a request
      // derived from them is kept: owner decision 39 of 2026-12-10)
      expect((await t.putModel(P, KEY, ends())).status).toBe(200);
      await amend('End_1', 'Erstes Ende, ersetzt');
      await amend('End_2', 'Zweites Ende, ersetzt');
      // once: one change, and one derivation from the new bytes (the server before counted it
      // twice, at the new bytes' reading and at their derivation, and answered 409)
      const once = gate(
        (op, key, xml, a) => op === 'amend' && key === KEY && withdrawn(a) && from('Prüfen')(xml),
      );
      const withdrawing = withdraw(await idOf('End_1'));
      await once.started;
      expect((await t.putModel(P, KEY, ends('Neu prüfen'))).status).toBe(200);
      const after = parses.length;
      once.release();
      const res = await withdrawing;
      expect(res.status, (await res.clone().text()).slice(0, 300)).toBe(201);
      expect(parses.slice(after).filter((x) => x === `amend ${KEY}`)).toHaveLength(1);
      expect(await headLabels()).toMatchObject({
        Task_1: 'Neu prüfen',
        End_1: '',
        End_2: 'Zweites Ende, ersetzt',
      });
      // twice: 409, nothing of the withdrawal written
      await amend('End_1', 'Erstes Ende, neu');
      await amend('End_3', 'Drittes Ende, ersetzt');
      const first = gate(
        (op, key, xml, a) =>
          op === 'amend' && key === KEY && withdrawn(a) && from('Neu prüfen')(xml),
      );
      const second = gate(
        (op, key, xml, a) =>
          op === 'amend' && key === KEY && withdrawn(a) && from('Anders prüfen')(xml),
      );
      const refused = withdraw(await idOf('End_1'));
      await first.started;
      expect((await t.putModel(P, KEY, ends('Anders prüfen'))).status).toBe(200);
      first.release();
      await second.started;
      expect((await t.putModel(P, KEY, ends('Zuletzt prüfen'))).status).toBe(200);
      second.release();
      const conflict = await refused;
      expect(conflict.status).toBe(409);
      expect(await conflict.json()).toMatchObject({ code: 'conflict' });
      await expect(idOf('End_1')).resolves.toBeDefined();
      expect(await headLabels()).toMatchObject({
        Task_1: 'Zuletzt prüfen',
        End_1: 'Erstes Ende, neu',
        End_2: 'Zweites Ende, ersetzt',
        End_3: 'Drittes Ende, ersetzt',
      });
    } finally {
      gates.splice(0);
      await withdrawAll();
      expect((await t.putModel(P, KEY, ends())).status).toBe(200);
    }
  });

  it('reads a dry run again where the amendments change twice while it reads, never 409 (blind review 17)', async () => {
    await amend('End_1', 'Erstes Ende');
    // a label no test read before: what the withdrawal derives is not kept yet
    await amend('End_4', 'Viertes Ende, Probelauf');
    const previewed = (amendments: unknown) =>
      !elementsOf(amendments).includes('End_1') && elementsOf(amendments).includes('End_4');
    const first = gate((op, key, _x, a) => op === 'amend' && key === KEY && previewed(a));
    const second = gate((op, key, _x, a) => op === 'amend' && key === KEY && previewed(a));
    const id = await idOf('End_1');
    const dryRun = t.asOwner(`${API}/amendments/${id}/withdrawal?dryRun=true`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    await first.started;
    await amend('End_2', 'Zweites Ende, Probelauf');
    first.release();
    await second.started;
    await amend('End_3', 'Drittes Ende, Probelauf');
    second.release();
    // what it previews is the withdrawal from what is live at its last reading
    const res = await dryRun;
    const body = await res.text();
    expect(res.status, body.slice(0, 300)).toBe(200);
    expect(body).toContain('End_1');
    // it wrote nothing
    await expect(idOf('End_1')).resolves.toBe(id);
  });
});

describe('the limit per caller (owner decision 39)', { timeout: 60_000 }, () => {
  const P = 'grenze';

  beforeAll(async () => {
    t = startTestApp(database, { analysis: gated });
    await t.createProject(P, 'Grenze');
  });

  it("refuses a caller's fourth parse-heavy request with 429 and Retry-After while a second caller is served", async () => {
    const reader = await t.createToken(P, ['analyzr:read']);
    const dryRun = (key: string) => {
      const form = new FormData();
      form.append(
        'files',
        new Blob([other(key.replace(/\W/g, ''))], { type: 'application/xml' }),
        `${key}.bpmn`,
      );
      return t.asToken(reader.secret, `/api/v1/projects/${P}/imports?dryRun=true`, {
        method: 'POST',
        body: form,
      });
    };
    const held = ['d1', 'd2', 'd3'].map((key) => ({
      key,
      gate: gate((op, k) => op === 'extract' && k === key),
    }));
    const runs = held.map(({ key }) => dryRun(key));
    try {
      await Promise.all(held.map((h) => h.gate.started));
      const fourth = await within(dryRun('d4'), 5_000);
      if (fourth === 'timeout') throw new Error('the fourth request was not refused');
      expect(fourth.status).toBe(429);
      expect(fourth.headers.get('retry-after')).toBe('2');
      expect(await fourth.json()).toMatchObject({
        code: 'too-many-requests',
        reason: 'caller-limit',
        limit: 3,
      });
      // a second caller meanwhile
      const owner = await within(t.putModel(P, 'grenze/owner', other('O')), 5_000);
      expect(owner === 'timeout' ? owner : owner.status).toBe(201);
    } finally {
      for (const h of held) h.gate.release();
    }
    for (const res of await Promise.all(runs)) expect(res.status).toBe(200);
    // once answered, their slots are free again
    expect((await dryRun('d5')).status).toBe(200);
  });
});

describe('the parse pool over HTTP (owner decision 39)', { timeout: 60_000 }, () => {
  const STUB = new URL('../support/parse-worker-stub.ts', import.meta.url);
  const pools: ParsePool[] = [];

  function app(options: { maxQueued?: number; taskWallMs?: number } = {}): {
    pool: ParsePool;
    t: TestApp;
  } {
    const pool = new ParsePool({
      size: 1,
      taskCpuMs: 20_000,
      taskWallMs: options.taskWallMs ?? 30_000,
      maxOldGenerationSizeMb: 256,
      maxYoungGenerationSizeMb: 32,
      idleTimeoutMs: 60_000,
      workerUrl: STUB,
      ...(options.maxQueued === undefined ? {} : { maxQueued: options.maxQueued }),
    });
    pools.push(pool);
    return { pool, t: startTestApp(database, { analysis: poolAnalysis(pool) }) };
  }

  afterAll(async () => {
    await Promise.all(pools.map((p) => p.close()));
  });

  /** Resolves once `check` holds (a request reached the pool, however busy the machine). */
  const until = (check: () => boolean) =>
    vi.waitFor(() => expect(check()).toBe(true), { timeout: 10_000, interval: 5 });

  async function exists(t: TestApp, project: string, key: string): Promise<boolean> {
    const res = await t.asOwner(`/api/v1/projects/${project}/models?limit=200`);
    return ((await res.json()) as { items: { key: string }[] }).items.some((m) => m.key === key);
  }

  it('answers 503 server-busy with Retry-After where the parse queue is full, and writes nothing', async () => {
    const { pool, t } = app({ maxQueued: 1 });
    await t.createProject('voll', 'Voll');
    expect((await t.putModel('voll', 'voll/warm', other('W'))).status).toBe(201);
    const before = pool.started;
    const holding = t.putModel('voll', 'voll/wait-3000', other('H'));
    await until(() => pool.started > before);
    const queued = t.putModel('voll', 'voll/queued', other('Q'));
    await until(() => pool.waiting === 1);
    const full = await t.putModel('voll', 'voll/full', other('F'));
    expect(full.status).toBe(503);
    expect(full.headers.get('retry-after')).toBe('5');
    expect(await full.json()).toMatchObject({
      code: 'server-busy',
      reason: 'parse-queue-full',
      maxQueued: 1,
    });
    expect((await holding).status).toBe(201);
    expect((await queued).status).toBe(201);
    expect(await exists(t, 'voll', 'voll/full')).toBe(false);
  });

  it('refuses a file whose wait for a worker and parse ran past the deadline', async () => {
    const { pool, t } = app({ taskWallMs: 2_000 });
    await t.createProject('frist', 'Frist');
    // asked again while the worker starts, which the deadline counts (up to 3.5 s under load)
    let warm = await t.putModel('frist', 'frist/warm', other('W'));
    for (let tries = 1; warm.status === 422 && tries < 10; tries++)
      warm = await t.putModel('frist', 'frist/warm', other('W'));
    expect(warm.status).toBe(201);
    const before = pool.started;
    const first = t.putModel('frist', 'frist/wait-1200', other('A'));
    // the second asks once the first holds the one worker: it waits 1.2 s, then reads 1.2 s
    await until(() => pool.started > before);
    const second = t.putModel('frist', 'frist-b/wait-1200', other('B'));
    expect((await first).status).toBe(201);
    const refused = await second;
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ code: 'bpmn-invalid', reason: 'server-busy' });
  });

  it('costs no parse and writes nothing for a request whose client went away while it was queued', async () => {
    const { pool, t } = app();
    await t.createProject('weg', 'Weg');
    expect((await t.putModel('weg', 'weg/warm', other('W'))).status).toBe(201);
    const started = pool.started;
    const holding = t.putModel('weg', 'weg/wait-3000', other('H'));
    await until(() => pool.started > started);
    const client = new AbortController();
    const gone = t.asOwner('/api/v1/projects/weg/models/by-key/weg%2Fgone', {
      method: 'PUT',
      headers: { 'content-type': 'application/xml' },
      body: other('G'),
      signal: client.signal,
    });
    await until(() => pool.waiting === 1);
    client.abort();
    const answer = await within(gone, 1_000);
    if (answer === 'timeout') throw new Error('the request waited on after its client went away');
    expect(pool.waiting).toBe(0);
    expect((await holding).status).toBe(201);
    // only the holding request was parsed
    expect(pool.started - started).toBe(1);
    expect(await exists(t, 'weg', 'weg/gone')).toBe(false);
  });
});

describe('an import past its parts (owner decision 39)', { timeout: 60_000 }, () => {
  it('refuses the 51st file before reading the rest of the body', async () => {
    const t = startTestApp(database);
    await t.createProject('teile', 'Teile');
    const boundary = 'grenzeTeile';
    const part = (i: number) =>
      `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="m${i}.bpmn"\r\n` +
      `Content-Type: application/xml\r\n\r\n${other(`T${i}`)}\r\n`;
    const chunks = [
      ...Array.from({ length: 51 }, (_, i) => part(i)),
      ...Array.from({ length: 200 }, () => `${'x'.repeat(64 * 1024)}`),
      `\r\n--${boundary}--\r\n`,
    ];
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const next = chunks[pulled];
        pulled++;
        if (next === undefined) controller.close();
        else controller.enqueue(new TextEncoder().encode(next));
      },
    });
    const res = await t.asOwner('/api/v1/projects/teile/imports', {
      method: 'POST',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      body,
      duplex: 'half',
    });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      code: 'validation-failed',
      detail: 'at most 50 files per import',
    });
    // the 51st part was the last one read, not the 12.5 MiB after it
    expect(pulled).toBeLessThanOrEqual(53);
  });
});

/** A process with `n` unnamed end events, `End_1` to `End_<n>`. */
function manyEnds(n: number, task = 'Prüfen'): string {
  const events = Array.from({ length: n }, (_, i) => `    <bpmn:endEvent id="End_${i + 1}" />`);
  return ends(task).replace(
    / {4}<bpmn:endEvent id="End_1" \/>[^]*<bpmn:endEvent id="End_4" \/>/,
    events.join('\n'),
  );
}

interface AmendAction {
  type: string;
  amend?: { modelId: string; targets: { elementId: string }[] };
}

describe(
  'only real parses count, owner decision 39 of 2026-12-10 (blind review 17)',
  { timeout: 60_000 },
  () => {
    it('loads every field of a question with 20 targets at once: one parse, no 429', async () => {
      const t = startTestApp(database, { analysis: gated });
      const P = 'felder';
      const KEY = 'felder/zwanzig';
      await t.createProject(P, 'Felder');
      expect((await t.putModel(P, KEY, manyEnds(20))).status).toBe(201);
      const page = (await (
        await t.asOwner(`/api/v1/projects/${P}/open-questions?limit=100`)
      ).json()) as {
        items: { kind: string; actions: AmendAction[] }[];
      };
      const action = page.items
        .find((q) => q.kind === 'unlabelled-boundary')
        ?.actions.find((a) => a.type === 'amend')?.amend;
      const ids = [...new Set(action?.targets.map((x) => x.elementId))];
      expect(ids).toHaveLength(20);
      parses.splice(0);
      const answers = await Promise.all(
        ids.map((id) =>
          t.asOwner(`/api/v1/projects/${P}/models/${action?.modelId}/elements/${id}/amendable`),
        ),
      );
      // all 20 at once, as the amend form loaded them (the server before answered 17 with 429)
      expect(answers.map((r) => r.status)).toEqual(ids.map(() => 200));
      expect(parses).toEqual([`readAmendable ${KEY}`]);
      expect(t.sharedParses.stats.joined + t.sharedParses.stats.found).toBe(19);
    });

    it('takes a slot for a read route only where it parses itself, not where it waits for or finds a parse', async () => {
      const t = startTestApp(database, { analysis: gated, callerLimit: 1 });
      const P = 'lesen';
      const KEY = 'lesen/ende';
      await t.createProject(P, 'Lesen');
      const put = await t.putModel(P, KEY, ends());
      const modelId = ((await put.json()) as { model: { id: string } }).model.id;
      const put2 = await t.putModel(P, 'lesen/anderes', other('L'));
      const otherId = ((await put2.json()) as { model: { id: string } }).model.id;
      const view = (model: string, element: string) =>
        t.asOwner(`/api/v1/projects/${P}/models/${model}/elements/${element}/amendable`);
      // the first view parses (the caller's one slot); a second of the same model waits for it
      const held = gate((op, key) => op === 'readAmendable' && key === KEY);
      const first = view(modelId, 'End_1');
      await held.started;
      const second = view(modelId, 'End_2');
      // the server before answered it 429 at once
      expect(await within(second, 300)).toBe('timeout');
      // a view that needs a parse of its own: refused, with Retry-After
      const third = await view(otherId, 'End_L');
      expect(third.status).toBe(429);
      expect(third.headers.get('retry-after')).toBe('2');
      expect(await third.json()).toMatchObject({
        code: 'too-many-requests',
        reason: 'caller-limit',
        limit: 1,
      });
      held.release();
      expect((await first).status).toBe(200);
      expect((await second).status).toBe(200);
      // the slot is free again
      expect((await view(otherId, 'End_L')).status).toBe(200);
      // a view that reads two documents itself (the uploaded bytes and the amended head) takes
      // its one slot once
      const amended = await t.asOwner(`/api/v1/projects/${P}/models/${modelId}/amendments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'if-match': '"r1"' },
        body: JSON.stringify({ items: [{ elementId: 'End_4', op: 'event-name', after: 'Ende' }] }),
      });
      expect(amended.status).toBe(201);
      t.sharedParses.clear();
      parses.splice(0);
      expect((await view(modelId, 'End_4')).status).toBe(200);
      expect(parses).toEqual([`readAmendable ${KEY}`, `readAmendable ${KEY}`]);
      // the change list read its heads once; kept, it and the views take no slot
      expect((await t.asOwner(`/api/v1/projects/${P}/amendments/export`)).status).toBe(200);
      const dry = gate((op, key) => op === 'extract' && key === 'lesen/probe');
      const form = new FormData();
      form.append('files', new Blob([other('Probe')]), 'lesen/probe.bpmn');
      const dryRun = t.asOwner(`/api/v1/projects/${P}/imports?dryRun=true`, {
        method: 'POST',
        body: form,
      });
      await dry.started;
      try {
        parses.splice(0);
        expect((await view(modelId, 'End_3')).status).toBe(200);
        expect((await t.asOwner(`/api/v1/projects/${P}/amendments/export`)).status).toBe(200);
        expect(parses).toEqual([]);
        // the write still counts from its start
        const write = await t.putModel(P, 'lesen/zweites', other('Z'));
        expect(write.status).toBe(429);
      } finally {
        dry.release();
      }
      expect((await dryRun).status).toBe(200);
    });

    it('keeps the slot of a view whose client went away while its parse goes on for another request', async () => {
      const t = startTestApp(database, { analysis: gated, callerLimit: 1 });
      const P = 'verlassen';
      const KEY = 'verlassen/ende';
      await t.createProject(P, 'Verlassen');
      const put = await t.putModel(P, KEY, ends());
      const modelId = ((await put.json()) as { model: { id: string } }).model.id;
      const put2 = await t.putModel(P, 'verlassen/anderes', other('V'));
      const otherId = ((await put2.json()) as { model: { id: string } }).model.id;
      const view = (model: string, element: string, signal?: AbortSignal) =>
        t.asOwner(`/api/v1/projects/${P}/models/${model}/elements/${element}/amendable`, {
          ...(signal === undefined ? {} : { signal }),
        });
      const held = gate((op, key) => op === 'readAmendable' && key === KEY);
      const leaving = new AbortController();
      const first = view(modelId, 'End_1', leaving.signal);
      await held.started;
      const second = view(modelId, 'End_2');
      expect(await within(second, 300)).toBe('timeout');
      leaving.abort();
      expect((await first).status).toBe(503);
      // the parse goes on for the second view, and still holds the caller's one slot
      const refused = await view(otherId, 'End_V');
      expect(refused.status).toBe(429);
      held.release();
      expect((await second).status).toBe(200);
      expect((await view(otherId, 'End_V')).status).toBe(200);
    });

    it("lets another demo visitor view while one visitor's three element views are read", async () => {
      const { createAnalyzrApp } = await import('../../src/app.ts');
      const { SESSION_COOKIE } = await import('@analyzr/contracts');
      const t = startTestApp(database, { analysis: libraryAnalysis });
      await t.createProject('schau', 'Schau');
      const put = await t.putModel('schau', 'schau/ende', manyEnds(6));
      const modelId = ((await put.json()) as { model: { id: string } }).model.id;
      await t.useCases.grantDemoVisitor();
      const ORIGIN = 'https://analyzr-demo.example';
      const demo = createAnalyzrApp({
        config: { authMode: 'local', webDist: null, demo: { publicOrigins: [ORIGIN] } },
        database,
        version: '0.0.0-test',
        analysis: gated,
      });
      const request = async (path: string, init: RequestInit = {}) =>
        demo.app.request(`${ORIGIN}${path}`, {
          ...init,
          headers: {
            host: 'analyzr-demo.example',
            origin: ORIGIN,
            ...(init.headers as Record<string, string>),
          },
        });
      const visitor = async () => {
        const opened = await request('/api/v1/session', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ client: 'analyzr-web' }),
        });
        const value = /analyzr_session=([^;]+)/.exec(opened.headers.get('set-cookie') ?? '')?.[1];
        return `${SESSION_COOKIE}=${value}`;
      };
      const a = await visitor();
      const b = await visitor();
      const view = (cookie: string, element: string) =>
        request(`/api/v1/projects/schau/models/${modelId}/elements/${element}/amendable`, {
          headers: { cookie },
        });
      const held = gate((op, key) => op === 'readAmendable' && key === 'schau/ende');
      const views = ['End_1', 'End_2', 'End_3'].map((element) => view(a, element));
      await held.started;
      // every visitor is one caller: the server before answered the second visitor 429 at once
      const other = view(b, 'End_4');
      expect(await within(other, 300)).toBe('timeout');
      const list = request('/api/v1/projects/schau/amendments/export', { headers: { cookie: b } });
      held.release();
      expect((await other).status).toBe(200);
      expect((await list).status).toBe(200);
      expect((await Promise.all(views)).map((r) => r.status)).toEqual([200, 200, 200]);
      // a later view finds the parse kept
      parses.splice(0);
      expect((await view(b, 'End_5')).status).toBe(200);
      expect(parses).toEqual([]);
    });

    it('reads an element again where its amendments change three times while it is read: 200, no 409', async () => {
      const t = startTestApp(database, { analysis: gated });
      const P = 'wechsel';
      const KEY = 'wechsel/ende';
      const API = `/api/v1/projects/${P}`;
      await t.createProject(P, 'Wechsel');
      const put = await t.putModel(P, KEY, manyEnds(6));
      const modelId = ((await put.json()) as { model: { id: string } }).model.id;
      for (const [i, element] of ['End_1', 'End_2', 'End_3', 'End_4'].entries()) {
        const res = await t.asOwner(`${API}/models/${modelId}/amendments`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'if-match': `"r${i + 1}"` },
          body: JSON.stringify({
            items: [{ elementId: element, op: 'event-name', after: element }],
          }),
        });
        expect(res.status).toBe(201);
      }
      const list = (await (await t.asOwner(`${API}/amendments?modelKey=${KEY}`)).json()) as {
        items: { id: string; elementId: string }[];
      };
      const idOf = (element: string) => list.items.find((a) => a.elementId === element)?.id;
      const isRead = (op: ParseOp, key: string) => op === 'readAmendable' && key === KEY;
      let held = gate(isRead);
      const reading = t.asOwner(`${API}/models/${modelId}/elements/End_6/amendable`);

      // three withdrawals, each while the element is read: each moves the head
      for (const element of ['End_2', 'End_3', 'End_4']) {
        await held.started;
        const withdrawn = await within(
          t.asOwner(`${API}/amendments/${idOf(element)}/withdrawal`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}',
          }),
          10_000,
        );
        expect(withdrawn === 'timeout' ? withdrawn : withdrawn.status).toBe(201);
        const next = gate(isRead);
        held.release();
        held = next;
      }
      // the last withdrawal derives the head the first amendment did: kept, it is read no more
      await Promise.race([held.started, reading]);
      held.release();
      gates.splice(0);
      // the server before answered 409, which the route does not declare
      const res = await reading;
      const body = await res.text();
      expect(res.status, body.slice(0, 300)).toBe(200);
      expect(JSON.parse(body)).toMatchObject({ elementId: 'End_6', headRev: 8 });
    });

    it('limits a caller to one request fewer than one worker and its queue: the owner is still served', async () => {
      const STUB = new URL('../support/parse-worker-stub.ts', import.meta.url);
      // what sharedParsePool() builds where availableParallelism() is 2 or less
      const pool = new ParsePool({
        size: 1,
        maxQueued: 2,
        taskCpuMs: 20_000,
        taskWallMs: 60_000,
        maxOldGenerationSizeMb: 256,
        maxYoungGenerationSizeMb: 32,
        idleTimeoutMs: 60_000,
        workerUrl: STUB,
      });
      try {
        const t = startTestApp(database, { analysis: poolAnalysis(pool), parsePool: pool });
        await t.createProject('kapazitaet', 'Kapazität');
        const reader = await t.createToken('kapazitaet', ['analyzr:read']);
        const dryRun = (key: string) => {
          const form = new FormData();
          form.append('files', new Blob([other(key.replace(/\W/g, ''))]), `kapazitaet/${key}.bpmn`);
          return t.asToken(reader.secret, '/api/v1/projects/kapazitaet/imports?dryRun=true', {
            method: 'POST',
            body: form,
          });
        };
        const held = ['a1/wait-1500', 'a2/wait-1500'].map((key) => dryRun(key));
        await vi.waitFor(() => expect(pool.running + pool.waiting).toBe(2), {
          timeout: 10_000,
          interval: 5,
        });
        // the caller's third: 429 (the server before let it fill the queue)
        const third = await dryRun('a3/wait-1500');
        expect(third.status).toBe(429);
        expect(await third.json()).toMatchObject({ reason: 'caller-limit', limit: 2 });
        expect(t.callerLimiter.limit).toBe(2);
        // another caller finds a place in the queue (the server before answered it 503)
        const owner = await t.putModel('kapazitaet', 'kapazitaet/owner', other('O'));
        expect(owner.status, (await owner.clone().text()).slice(0, 300)).toBe(201);
        for (const res of await Promise.all(held)) expect(res.status).toBe(200);
      } finally {
        await pool.close();
      }
    });

    it('imports a file whose model changed between the reading before the write and the write: 200, revised', async () => {
      const t = startTestApp(database, { analysis: gated, callerLimit: 10 });
      await t.createProject('zwischen', 'Zwischen');
      expect((await t.putModel('zwischen', 'zwischen/b', other('B'))).status).toBe(201);
      const held = gate((op, key) => op === 'extract' && key === 'zwischen/a');
      const form = new FormData();
      form.append('files', new Blob([other('A')]), 'zwischen/a.bpmn');
      form.append('files', new Blob([other('B')]), 'zwischen/b.bpmn');
      const importing = t.asOwner('/api/v1/projects/zwischen/imports', {
        method: 'POST',
        body: form,
      });
      await held.started;
      // b changes after the import found it unchanged, before its write
      expect((await t.putModel('zwischen', 'zwischen/b', other('B2'))).status).toBe(200);
      held.release();
      const res = await importing;
      const body = (await res.json()) as { files: { path: string; outcome: string }[] };
      expect(res.status, JSON.stringify(body).slice(0, 300)).toBe(200);
      expect(body.files.map((f) => `${f.path} ${f.outcome}`)).toEqual([
        'zwischen/a.bpmn created',
        'zwischen/b.bpmn revised',
      ]);
    });
  },
);
