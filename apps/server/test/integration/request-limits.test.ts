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
 * - an import past 50 files is refused before the rest of its body is read.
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
    const waiting = [1, 2, 3, 4].map(() =>
      gate((op, key) => op === 'readAmendable' && key === KEY),
    );
    const runs = ['End_1', 'End_2', 'End_3', 'End_4'].map((id) => amend(id, `Ende ${id}`, true));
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
    // twice: 409, and nothing of the withdrawal is written
    await amend('End_1', 'Erstes Ende');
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
      End_3: 'Drittes Ende',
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
    expect((await t.putModel('frist', 'frist/warm', other('W'))).status).toBe(201);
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
