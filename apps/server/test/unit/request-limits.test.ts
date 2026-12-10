/**
 * The request limits of owner decision 39 („Anfragegrenzen“) on the HTTP
 * side: the problems a full parse queue, a client gone and a caller past its
 * limit answer (with `Retry-After`), the limiter itself, and the multipart
 * counter that refuses an import past its parts before reading the rest.
 */
import { setTimeout as sleep } from 'node:timers/promises';

import { MAX_CALLER_REQUESTS, MAX_IMPORT_FILES, apiRoutes } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import {
  CALLER_LIMITED_ROUTES,
  CallerLimiter,
  callerLimitFor,
} from '../../src/http/caller-limit.ts';
import { PartCounter, multipartBoundary, readMultipart } from '../../src/http/multipart.ts';
import { problemFromError, problemResponse } from '../../src/http/problem.ts';
import { ParseAborted, ParseQueueFull } from '../../src/parse/pool.ts';
import { DomainError } from '../../src/domain/errors.ts';

describe('the problems of owner decision 39', () => {
  it('answers a full parse queue with 503 server-busy, reason parse-queue-full and Retry-After', async () => {
    const res = problemFromError(new ParseQueueFull(8));
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('5');
    expect(await res.json()).toMatchObject({
      code: 'server-busy',
      reason: 'parse-queue-full',
      maxQueued: 8,
      detail: "the server's queue of BPMN to read is full (8 waiting)",
    });
  });

  it('answers a request whose client went away quietly, as server-busy, not as a 500', async () => {
    const res = problemFromError(new ParseAborted());
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: 'server-busy', reason: 'client-gone' });
  });

  it('gives every 429 and 503 a Retry-After, and no other problem', () => {
    expect(problemResponse('too-many-requests').headers.get('retry-after')).toBe('2');
    expect(problemResponse('server-busy').headers.get('retry-after')).toBe('5');
    // the candidate pass's 503 of a domain error has it too
    const busy = problemFromError(new DomainError('server-busy', 'no pass'));
    expect(busy.headers.get('retry-after')).toBe('5');
    expect(problemResponse('conflict').headers.get('retry-after')).toBeNull();
    expect(problemResponse('bpmn-invalid').headers.get('retry-after')).toBeNull();
    // a caller names its own
    expect(
      problemResponse('too-many-requests', 'x', {}, { 'retry-after': '7' }).headers.get(
        'retry-after',
      ),
    ).toBe('7');
  });
});

describe('the limiter per caller', () => {
  it(`gives a principal ${MAX_CALLER_REQUESTS} slots by default, each released once`, () => {
    const limiter = new CallerLimiter();
    expect(limiter.limit).toBe(MAX_CALLER_REQUESTS);
    const held = [1, 2, 3].map(() => limiter.tryAcquire('owner'));
    expect(held.every((release) => release !== undefined)).toBe(true);
    expect(limiter.tryAcquire('owner')).toBeUndefined();
    // another principal is not affected
    const other = limiter.tryAcquire('agent');
    expect(other).toBeDefined();
    held[0]?.();
    held[0]?.();
    expect(limiter.inFlightOf('owner')).toBe(2);
    const again = limiter.tryAcquire('owner');
    expect(again).toBeDefined();
    expect(limiter.tryAcquire('owner')).toBeUndefined();
    for (const release of [...held.slice(1), again, other]) release?.();
    expect(limiter.inFlightOf('owner')).toBe(0);
    expect(limiter.inFlightOf('agent')).toBe(0);
  });

  it('allows one request fewer than the parse pool has workers and queue places, 3 at most and 1 at least („Limit nach Kapazität“)', () => {
    // a server with one worker and its queue of two: 2 (blind review 17)
    expect(callerLimitFor({ size: 1, maxQueued: 2 })).toBe(2);
    expect(callerLimitFor({ size: 2, maxQueued: 4 })).toBe(MAX_CALLER_REQUESTS);
    expect(callerLimitFor({ size: 4, maxQueued: 8 })).toBe(MAX_CALLER_REQUESTS);
    // no bound on the queue: the default
    expect(callerLimitFor({ size: 1 })).toBe(MAX_CALLER_REQUESTS);
    expect(callerLimitFor({ size: 1, maxQueued: 1 })).toBe(1);
    expect(callerLimitFor({ size: 1, maxQueued: 0 })).toBe(1);
  });

  it('refuses a limit below one', () => {
    expect(() => new CallerLimiter(0)).toThrow('invalid caller limit 0');
    expect(() => new CallerLimiter(1.5)).toThrow('invalid caller limit 1.5');
  });

  it('covers the routes whose contracts declare 429, and only those', () => {
    const declaring = Object.values(apiRoutes)
      .filter((route) => '429' in (route.responses as Record<string, unknown>))
      .map((route) => route.operationId)
      .sort();
    expect(CALLER_LIMITED_ROUTES.map((route) => route.operationId).sort()).toEqual(declaring);
  });
});

/** A multipart body of the given parts (name, filename?, content). */
function multipart(
  boundary: string,
  parts: Array<{ name: string; filename?: string; content: string }>,
): string {
  const lines = parts.map(
    (p) =>
      `--${boundary}\r\nContent-Disposition: form-data; name="${p.name}"` +
      `${p.filename === undefined ? '' : `; filename="${p.filename}"`}\r\n` +
      `${p.filename === undefined ? '' : 'Content-Type: application/xml\r\n'}\r\n${p.content}\r\n`,
  );
  return `${lines.join('')}--${boundary}--\r\n`;
}

const files = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    name: 'files',
    filename: `m${i}.bpmn`,
    content: `<x${i}/>`,
  }));

describe('the multipart counter of an import', () => {
  const limits = { maxFiles: MAX_IMPORT_FILES, maxParts: 64 };

  it('counts files, manifests and parts, however the body is cut into chunks', () => {
    const boundary = 'b0undary';
    const body = Buffer.from(
      multipart(boundary, [
        ...files(3),
        { name: 'files[]', filename: 'n.bpmn', content: '--b0und' },
        { name: 'manifest', content: '{"format":"analyzr-import/1"}' },
        { name: 'other', content: 'x' },
      ]),
    );
    for (const size of [1, 2, 7, 64, body.length]) {
      const counter = new PartCounter(boundary, limits);
      for (let at = 0; at < body.length; at += size) counter.push(body.subarray(at, at + size));
      expect(
        { files: counter.files, manifests: counter.manifests, parts: counter.parts },
        `${size}`,
      ).toEqual({ files: 4, manifests: 1, parts: 6 });
    }
  });

  it('refuses the 51st file part as it arrives', () => {
    const boundary = 'xyz';
    const body = Buffer.from(multipart(boundary, files(MAX_IMPORT_FILES + 1)));
    const counter = new PartCounter(boundary, limits);
    const fiftieth = body.indexOf(`name="files"; filename="m${MAX_IMPORT_FILES}.bpmn"`);
    // everything up to the 51st part's header passes
    counter.push(body.subarray(0, fiftieth));
    expect(counter.files).toBe(MAX_IMPORT_FILES);
    expect(() => counter.push(body.subarray(fiftieth))).toThrow(
      `at most ${MAX_IMPORT_FILES} files per import`,
    );
  });

  it('refuses a second manifest and parts past the bound', () => {
    const second = new PartCounter('b', limits);
    expect(() =>
      second.push(
        Buffer.from(
          multipart('b', [
            { name: 'manifest', content: '{}' },
            { name: 'manifest', content: '{}' },
          ]),
        ),
      ),
    ).toThrow('at most one `manifest` part per import');
    const many = new PartCounter('b', limits);
    const others = Array.from({ length: 65 }, (_, i) => ({ name: `f${i}`, content: 'x' }));
    expect(() => many.push(Buffer.from(multipart('b', others)))).toThrow(
      `at most 64 parts per import (${MAX_IMPORT_FILES} files and one manifest)`,
    );
  });

  it('counts nothing after the closing delimiter', () => {
    const counter = new PartCounter('b', limits);
    counter.push(Buffer.from(`${multipart('b', files(1))}epilogue\r\n--b\r\n\r\n`));
    expect(counter.parts).toBe(1);
  });

  it('reads the boundary of a content type', () => {
    expect(multipartBoundary('multipart/form-data; boundary=abc')).toBe('abc');
    expect(multipartBoundary('multipart/form-data; boundary="a b"')).toBe('a b');
    expect(multipartBoundary('multipart/form-data')).toBeUndefined();
    expect(multipartBoundary(`multipart/form-data; boundary=${'x'.repeat(71)}`)).toBeUndefined();
  });
});

describe('reading an import body', () => {
  const limits = { maxBytes: 10_000, maxFiles: 3, maxParts: 6, tooLarge: 'too large' };

  /** A request whose body streams `chunks`, counting how many were pulled and whether it was cancelled. */
  function streamed(boundary: string, chunks: string[]) {
    let pulled = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const next = chunks[pulled];
        pulled++;
        if (next === undefined) controller.close();
        else controller.enqueue(new TextEncoder().encode(next));
      },
      cancel() {
        cancelled = true;
      },
    });
    const request = new Request('http://x/import', {
      method: 'POST',
      body,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      duplex: 'half',
    });
    return { request, pulled: () => pulled, cancelled: () => cancelled };
  }

  it('parses a body within its limits as form data', async () => {
    const text = multipart('q', [...files(2), { name: 'manifest', content: '{}' }]);
    const { request } = streamed('q', [text.slice(0, 10), text.slice(10)]);
    const form = await readMultipart(request, limits);
    expect(form.getAll('files').map((f) => (f as File).name)).toEqual(['m0.bpmn', 'm1.bpmn']);
    expect(form.get('manifest')).toBe('{}');
  });

  it('stops reading at the part past the limit: the rest of the body is never pulled', async () => {
    const parts = files(10).map((p) => multipart('q', [p]).replace(/--q--\r\n$/, ''));
    const chunks = [...parts, '--q--\r\n'];
    const { request, pulled } = streamed('q', chunks);
    await expect(readMultipart(request, limits)).rejects.toMatchObject({
      code: 'validation-failed',
      message: 'at most 3 files per import',
    });
    // the 4th file's chunk was the last one read
    expect(pulled()).toBeLessThanOrEqual(5);
  });

  it('leaves a refused body to its owner: its lock released, never cancelled', async () => {
    const parts = files(10).map((p) => multipart('q', [p]).replace(/--q--\r\n$/, ''));
    const { request, cancelled } = streamed('q', [...parts, '--q--\r\n']);
    await expect(readMultipart(request, limits)).rejects.toMatchObject({
      code: 'validation-failed',
    });
    // the server's adapter discards the rest or closes after the answer; a cancel stops
    // nothing there and raced a FormData body in Node 24.21 (the next test)
    expect(cancelled()).toBe(false);
    expect(request.body?.locked).toBe(false);
  });

  it('refuses a body undici made from a FormData without an unhandled rejection (CI of PR #46)', async () => {
    // The integration tests send such bodies in process. Node 24.21's undici fills them from
    // a loop of its own that a cancel does not stop: its next enqueue threw „ReadableStream
    // is already closed“ as an unhandled rejection. (Node 24.23's undici pulls instead;
    // there the cancel was harmless.)
    const seen: unknown[] = [];
    const onRejection = (reason: unknown) => seen.push(reason);
    process.on('unhandledRejection', onRejection);
    try {
      const form = new FormData();
      for (let i = 0; i < 10; i++) form.append('files', new File([`<m${i}/>`], `m${i}.bpmn`));
      form.append('pad', new File([new Uint8Array(4 * 1024 * 1024)], 'pad.bin'));
      const request = new Request('http://x/import', { method: 'POST', body: form });
      await expect(readMultipart(request, limits)).rejects.toMatchObject({
        message: 'at most 3 files per import',
      });
      // the loop has long filled the 4 MiB in
      await sleep(250);
      expect(seen).toEqual([]);
    } finally {
      process.off('unhandledRejection', onRejection);
    }
  });

  it('refuses past its bytes while reading, and from Content-Length before', async () => {
    const big = multipart('q', [{ name: 'files', filename: 'a.bpmn', content: 'x'.repeat(6_000) }]);
    const { request, pulled } = streamed('q', [big, big, big, big]);
    await expect(readMultipart(request, limits)).rejects.toMatchObject({
      code: 'payload-too-large',
      message: 'too large',
    });
    expect(pulled()).toBeLessThanOrEqual(3);
    const declared = new Request('http://x/import', {
      method: 'POST',
      body: 'x',
      headers: { 'content-type': 'multipart/form-data; boundary=q', 'content-length': '20000' },
    });
    await expect(readMultipart(declared, limits)).rejects.toMatchObject({
      code: 'payload-too-large',
    });
  });

  it('refuses a body without a boundary or that is no form data', async () => {
    const none = new Request('http://x', {
      method: 'POST',
      body: 'x',
      headers: { 'content-type': 'multipart/form-data' },
    });
    await expect(readMultipart(none, limits)).rejects.toMatchObject({
      code: 'validation-failed',
      message: 'the multipart body names no boundary',
    });
    const broken = streamed('q', ['--q\r\nContent-Disposition: form-data; name="files"']);
    await expect(readMultipart(broken.request, limits)).rejects.toMatchObject({
      code: 'validation-failed',
      message: 'the body is no valid multipart/form-data',
    });
  });
});
