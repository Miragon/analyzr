/**
 * While the server is too busy for the head's candidate pass (owner decision
 * 36, the owner's „Zurückhalten, Schreiben ablehnen“ of blind review 14):
 * the open questions raise no `isolated-process` (without candidates every
 * process looks isolated) and the list and the export say that candidates
 * are missing; the writes that rest on the open questions answer 503
 * `server-busy` and write nothing; the landscape and the findings say that
 * `claim-bound` is missing; and no such answer is kept: no `ETag`,
 * `Cache-Control: no-store`.
 */
import type {
  FindingList,
  Landscape,
  OpenQuestionPage,
  ProjectSummary,
  PutModelResult,
} from '@analyzr/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { libraryAnalysis } from '../../src/analysis.ts';
import type { AnalysisPort } from '../../src/domain/ports.ts';
import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import { fakeAnalysis, fakeBpmn } from '../support/fake-analysis.ts';
import { bandFanOut, RECEIVER, SENDER } from '../support/fan-out.ts';
import { mcpCaller } from '../support/mcp.ts';

const P = 'busy';
const API = `/api/v1/projects/${P}`;
const BASE = `${API}/open-questions`;

describe('reads and writes while the server is too busy for the candidates (blind review 14)', () => {
  let database: TestDatabase;
  let t: TestApp;
  let busy = false;
  let receiverId = '';
  beforeAll(async () => {
    database = await createTestDatabase();
    const analysis: AnalysisPort = {
      ...fakeAnalysis(),
      candidatePass: (request) =>
        busy
          ? Promise.resolve({ ok: false, reason: 'server-busy' })
          : libraryAnalysis.candidatePass(request),
      cachedCandidatePass: (version) =>
        busy ? undefined : libraryAnalysis.cachedCandidatePass(version),
    };
    t = startTestApp(database, { analysis });
    await t.createProject(P);
    // Five throws and five catches whose names share words, none equal: lexical candidates join
    // the two processes, no relation does.
    const specs = bandFanOut(5);
    for (const key of [SENDER, RECEIVER]) {
      const res = await t.putModel(P, key, fakeBpmn(specs[key] ?? { processes: [] }));
      expect(res.status).toBe(201);
      if (key === RECEIVER) receiverId = ((await res.json()) as PutModelResult).model.id;
    }
  }, 120_000);
  afterAll(() => database.drop());

  const get = (path: string) => t.asOwner(path);
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    t.asOwner(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const page = async () => {
    const res = await get(BASE);
    expect(res.status).toBe(200);
    return { res, page: (await res.json()) as OpenQuestionPage };
  };
  const isolated = (p: OpenQuestionPage) => p.items.filter((q) => q.kind === 'isolated-process');

  it('raises no isolated process without candidates, says why, and keeps no such answer', async () => {
    busy = false;
    const ready = await page();
    expect(isolated(ready.page)).toEqual([]);
    expect(ready.page.candidatesUnavailable).toBeUndefined();
    expect(ready.res.headers.get('cache-control')).toBeNull();

    busy = true;
    const degraded = await page();
    // Without the fix, both processes looked isolated: two phantom questions.
    expect(isolated(degraded.page)).toEqual([]);
    expect(degraded.page.candidatesUnavailable).toBe('server-busy');
    expect(degraded.res.headers.get('cache-control')).toBe('no-store');

    const md = await get(`${BASE}/export?format=markdown&kind=isolated-process`);
    expect(md.status).toBe(200);
    expect(md.headers.get('analyzr-candidates-unavailable')).toBe('server-busy');
    const text = await md.text();
    expect(text).toContain('Hinweis: Der Server war gerade zu beschäftigt');
    expect(text).toContain('Keine offenen Fragen.');
    const csv = await get(`${BASE}/export?format=csv`);
    expect(csv.headers.get('analyzr-candidates-unavailable')).toBe('server-busy');

    const summary = await get(`${API}/summary`);
    expect(((await summary.json()) as ProjectSummary).candidates).toEqual({
      state: 'unavailable',
      reason: 'server-busy',
    });
    expect(summary.headers.get('cache-control')).toBe('no-store');
  });

  it('says so over MCP too (M6 S7 step 5)', async () => {
    const mcp = await mcpCaller(t, (await t.createToken(P, ['analyzr:read'])).secret);
    try {
      for (const now of [false, true]) {
        busy = now;
        const rest = (await page()).page;
        const out = await mcp.call('list_open_questions', { projectId: P });
        expect(out.isError, out.text).toBe(false);
        expect(out.data?.['candidatesUnavailable']).toBe(now ? 'server-busy' : undefined);
        expect((out.data as unknown as OpenQuestionPage).items.map((q) => q.id)).toEqual(
          rest.items.map((q) => q.id),
        );
      }
    } finally {
      busy = false;
      await mcp.close();
    }
  });

  it('says that claim-bound is missing, without an ETag a later read could match', async () => {
    busy = true;
    const degraded = await get(`${API}/landscape`);
    expect(((await degraded.json()) as Landscape).claimBoundUnavailable).toBe('server-busy');
    expect(degraded.headers.get('etag')).toBeNull();
    expect(degraded.headers.get('cache-control')).toBe('no-store');
    const findings = await get(`${API}/findings`);
    expect(((await findings.json()) as FindingList).claimBoundUnavailable).toBe('server-busy');
    expect(findings.headers.get('cache-control')).toBe('no-store');

    busy = false;
    const ready = await get(`${API}/landscape`);
    expect(((await ready.json()) as Landscape).claimBoundUnavailable).toBeUndefined();
    const etag = ready.headers.get('etag');
    expect(etag).toMatch(/^"s\d+"$/);
    expect(ready.headers.get('cache-control')).toBe('no-cache');
    const again = await t.asOwner(`${API}/landscape`, { headers: { 'if-none-match': etag ?? '' } });
    expect(again.status).toBe(304);
    const listed = await get(`${API}/findings`);
    expect(((await listed.json()) as FindingList).claimBoundUnavailable).toBeUndefined();
    expect(listed.headers.get('cache-control')).toBeNull();
  });

  it('refuses the writes that rest on the open questions with 503, and writes nothing', async () => {
    busy = false;
    const { page: ready } = await page();
    const [first, second] = ready.items.filter((q) => q.actions.some((a) => a.type === 'outside'));
    if (!first || !second) throw new Error('no item offers outside');
    const marked = await post(`${BASE}/${first.id}/actions`, { type: 'outside' });
    expect(marked.status).toBe(201);
    const mark = ((await page()).page.items.find((q) => q.id === first.id)?.answers ?? []).find(
      (a) => a.role === 'outside-mark',
    );
    if (!mark) throw new Error('no outside mark');
    const model = (await (await get(`${API}/models/${receiverId}`)).json()) as {
      headRev: number;
    };
    // The amendable view's ETag is the head's, for `If-Match`: never kept (it may rest on open
    // questions read without candidates), never answered with a 304.
    const amendable = await get(`${API}/models/${receiverId}/elements/Process_Receiver/amendable`);
    expect(amendable.status).toBe(200);
    expect(amendable.headers.get('etag')).toBe(`"r${model.headRev}"`);
    expect(amendable.headers.get('cache-control')).toBe('private, no-store');
    const amend = (dryRun: boolean) =>
      post(
        `${API}/models/${receiverId}/amendments${dryRun ? '?dryRun=true' : ''}`,
        { items: [{ elementId: 'Process_Receiver', op: 'process-documentation', after: 'Neu' }] },
        { 'if-match': `"r${model.headRev}"` },
      );
    // One after another: the note, the sheet and its dry run, an action, the mark's
    // withdrawal, an amendment's dry run and the amendment.
    const writes: Array<() => Promise<Response>> = [
      () => post(`${BASE}/${second.id}/answers`, { text: 'Eine Notiz' }),
      () => post(`${BASE}/answers`, { rows: [{ id: second.id, text: 'Aus dem Bogen' }] }),
      () => post(`${BASE}/answers?dryRun=true`, { rows: [{ id: second.id, text: 'Bogen' }] }),
      () => post(`${BASE}/${second.id}/actions`, { type: 'outside' }),
      () => post(`${BASE}/${first.id}/answers/${mark.id}/withdrawal`, {}),
      () => amend(true),
      () => amend(false),
    ];
    const seqBefore = (await (await get(API)).json()) as { lastSeq: number };

    busy = true;
    for (const [i, write] of writes.entries()) {
      const res = await write();
      expect(res.status, `write ${i}`).toBe(503);
      expect(await res.json()).toMatchObject({ code: 'server-busy', status: 503 });
    }
    // Nothing was written.
    expect(((await (await get(API)).json()) as { lastSeq: number }).lastSeq).toBe(
      seqBefore.lastSeq,
    );

    // Once the pass is there, each goes through.
    busy = false;
    const statuses: number[] = [];
    for (const write of writes) statuses.push((await write()).status);
    expect(statuses).toEqual([201, 200, 200, 201, 201, 200, 201]);
  });
});
