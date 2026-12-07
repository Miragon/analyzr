import { readFile } from 'node:fs/promises';

import { buildOpenApiDocument } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import { createAnalyzrClient, getHealth, listProjects } from '../src/index.ts';

function recordingFetch(body: unknown, status = 200) {
  const calls: Request[] = [];
  const fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(new Request(input, init));
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  return { calls, fetch };
}

describe('createAnalyzrClient', () => {
  it('calls /health without a token', async () => {
    const { calls, fetch } = recordingFetch({ status: 'ok', version: '1', db: 'ok' });
    const client = createAnalyzrClient({ baseUrl: 'http://127.0.0.1:7400/', fetch });
    const { data } = await getHealth({ client });
    expect(data).toEqual({ status: 'ok', version: '1', db: 'ok' });
    expect(calls[0]?.url).toBe('http://127.0.0.1:7400/health');
    expect(calls[0]?.headers.get('authorization')).toBeNull();
  });

  it('drops every trailing slash of the base URL', async () => {
    const { calls, fetch } = recordingFetch({ items: [], nextCursor: null });
    const client = createAnalyzrClient({ baseUrl: 'http://127.0.0.1:7400///', fetch });
    await listProjects({ client });
    await getHealth({ client });
    expect(calls.map((c) => c.url)).toEqual([
      'http://127.0.0.1:7400/api/v1/projects',
      'http://127.0.0.1:7400/health',
    ]);
  });

  // `/\/+$/` took about 6.5 s on 100,000 slashes followed by another character (CodeQL
  // js/polynomial-redos)
  it('reads a base URL with a long run of slashes in linear time', () => {
    const run = '/'.repeat(100_000);
    const started = performance.now();
    const kept = createAnalyzrClient({ baseUrl: `http://127.0.0.1:7400${run}x` });
    const stripped = createAnalyzrClient({ baseUrl: `http://127.0.0.1:7400${run}` });
    expect(performance.now() - started).toBeLessThan(500);
    expect(kept.getConfig().baseUrl).toBe(`http://127.0.0.1:7400${run}x`);
    expect(stripped.getConfig().baseUrl).toBe('http://127.0.0.1:7400');
  });

  it('sends the agent token as bearer and query parameters', async () => {
    const { calls, fetch } = recordingFetch({ items: [], nextCursor: null });
    const client = createAnalyzrClient({ token: 'analyzr_at_secret', fetch });
    const { data } = await listProjects({ client, query: { limit: 10 } });
    expect(data).toEqual({ items: [], nextCursor: null });
    expect(calls[0]?.url).toBe('http://127.0.0.1:7400/api/v1/projects?limit=10');
    expect(calls[0]?.headers.get('authorization')).toBe('Bearer analyzr_at_secret');
  });

  it('returns problems as errors', async () => {
    const problem = {
      type: 'urn:analyzr:problem:not-implemented',
      title: 'Not implemented',
      status: 501,
      code: 'not-implemented',
    };
    const { fetch } = recordingFetch(problem, 501);
    const client = createAnalyzrClient({ fetch });
    const { data, error, response } = await listProjects({ client });
    expect(data).toBeUndefined();
    expect(response?.status).toBe(501);
    expect(error).toEqual(problem);
  });
});

describe('generated client', () => {
  it('was generated from the current contracts (run `pnpm --filter @analyzr/client generate`)', async () => {
    const committed = await readFile(new URL('../openapi.json', import.meta.url), 'utf8');
    expect(committed).toBe(`${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`);
  });
});
