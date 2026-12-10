/**
 * An import refused while its body streams (owner decision 39), over a real
 * socket as `main.ts` serves it (@hono/node-server's `serve`): the problem
 * reaches a client that is still sending, from Node's fetch with a FormData
 * (as the CLI and the integrate plugin send) and with a stream, and from a
 * client that ignores the early answer and keeps sending; neither side sees
 * an unhandled rejection. CI of PR #46 found such a rejection only for the
 * in-process requests (undici's FormData body in Node 24.21, pinned in
 * test/unit/request-limits.test.ts); these tests pin what a real client gets,
 * which was the same before that fix.
 */
import net from 'node:net';

import { MAX_IMPORT_BYTES, MAX_IMPORT_FILES } from '@analyzr/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { startTestApp, type TestApp } from '../support/app.ts';
import { createTestDatabase, type TestDatabase } from '../support/db.ts';
import { listen } from '../support/http.ts';

const MiB = 1024 * 1024;
const PATH = '/api/v1/projects/socket/imports';
const BOUNDARY = 'grenzeSocket';
const bpmn = (i: number) => `<?xml version="1.0"?><definitions id="d${i}"/>`;

let database: TestDatabase;
let t: TestApp;
let server: { url: string; close: () => Promise<void> };
const rejections: unknown[] = [];
const onRejection = (reason: unknown) => rejections.push(reason);

beforeAll(async () => {
  process.on('unhandledRejection', onRejection);
  database = await createTestDatabase();
  t = startTestApp(database);
  await t.createProject('socket', 'Socket');
  server = await listen(t.app.fetch);
});

afterAll(async () => {
  await server.close();
  await database.drop();
  process.off('unhandledRejection', onRejection);
});

afterEach(async () => {
  // late ones too: the adapter closes a connection it could not drain 500 ms after the answer
  await new Promise((resolve) => setTimeout(resolve, 600));
  expect(rejections).toEqual([]);
});

/** A FormData whose offending parts come first and `tail` bytes after them. */
function form(parts: (f: FormData) => void, tail = 8 * MiB): FormData {
  const f = new FormData();
  parts(f);
  f.append('pad', new File([new Uint8Array(tail)], 'pad.bin'));
  return f;
}

async function post(
  body: FormData | ReadableStream<Uint8Array>,
): Promise<{ status: number; problem: unknown }> {
  const init: RequestInit =
    body instanceof FormData
      ? { method: 'POST', headers: { cookie: t.ownerCookie }, body }
      : {
          method: 'POST',
          headers: {
            cookie: t.ownerCookie,
            'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
          },
          body,
          duplex: 'half',
        };
  const res = await fetch(`${server.url}${PATH}`, init);
  return { status: res.status, problem: await res.json() };
}

describe('an import refused while it streams, over a real socket', { timeout: 60_000 }, () => {
  it('answers a second manifest with its problem', async () => {
    const manifest = JSON.stringify({ format: 'analyzr-import/1', files: [] });
    const res = await post(
      form((f) => {
        f.append('files', new File([bpmn(0)], 'a.bpmn'));
        f.append('manifest', manifest);
        f.append('manifest', manifest);
      }),
    );
    expect(res).toMatchObject({
      status: 422,
      problem: {
        code: 'validation-failed',
        reason: 'invalid-manifest',
        detail: 'at most one `manifest` part per import',
      },
    });
  });

  it('answers the 51st file, the 65th part and a part header past 16 KiB with their problems', async () => {
    const files = await post(
      form((f) => {
        for (let i = 0; i <= MAX_IMPORT_FILES; i++) {
          f.append('files', new File([bpmn(i)], `m/f${i}.bpmn`));
        }
      }),
    );
    expect(files).toMatchObject({
      status: 422,
      problem: {
        code: 'validation-failed',
        detail: `at most ${MAX_IMPORT_FILES} files per import`,
      },
    });
    const parts = await post(
      form((f) => {
        for (let i = 0; i < 65; i++) f.append('x', `v${i}`);
      }),
    );
    expect(parts).toMatchObject({
      status: 422,
      problem: {
        code: 'validation-failed',
        detail: `at most 64 parts per import (${MAX_IMPORT_FILES} files and one manifest)`,
      },
    });
    // a 100 KiB file name: the header block spans the socket's chunks
    const header = await post(
      form((f) => f.append('files', new File([bpmn(0)], `${'n'.repeat(100 * 1024)}.bpmn`))),
    );
    expect(header).toMatchObject({
      status: 422,
      problem: {
        code: 'validation-failed',
        detail: 'the header of a part may have at most 16384 bytes',
      },
    });
  });

  it('answers more than 26 MiB sent chunked, without Content-Length, with 413 and stops the client', async () => {
    const total = 128 * MiB;
    let pulled = 0;
    const head = new TextEncoder().encode(
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="files"; filename="big.bpmn"\r\n\r\n`,
    );
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulled === 0) {
          pulled += head.byteLength;
          controller.enqueue(head);
        } else if (pulled >= total) {
          controller.close();
        } else {
          pulled += 64 * 1024;
          controller.enqueue(new Uint8Array(64 * 1024));
        }
      },
    });
    const res = await post(body);
    expect(res).toMatchObject({
      status: 413,
      problem: {
        code: 'payload-too-large',
        detail: `an import may have at most ${MAX_IMPORT_BYTES} bytes`,
      },
    });
    // the server read 26 MiB, the sockets' buffers hold a few more: the client stopped long before
    expect(pulled).toBeLessThan(64 * MiB);
  });

  it('answers a client that keeps sending after the answer, which then sees the connection end', async () => {
    const parts = Array.from(
      { length: MAX_IMPORT_FILES + 1 },
      (_, i) =>
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="files"; filename="m${i}.bpmn"\r\n\r\n${bpmn(i)}\r\n`,
    ).join('');
    const body = Buffer.concat([
      Buffer.from(parts),
      Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="pad"\r\n\r\n`),
      Buffer.alloc(20 * MiB, 0x61),
      Buffer.from(`\r\n--${BOUNDARY}--\r\n`),
    ]);
    const { port } = new URL(server.url);
    const answer = await new Promise<string>((resolve) => {
      let received = '';
      const socket = net.connect(Number(port), '127.0.0.1');
      socket.on('data', (d: Buffer) => (received += d.toString('latin1')));
      // the adapter ends a connection it cannot drain; a write after that fails (EPIPE)
      socket.on('error', () => undefined);
      socket.on('close', () => resolve(received));
      socket.write(
        `POST ${PATH} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nCookie: ${t.ownerCookie}\r\n` +
          `Content-Type: multipart/form-data; boundary=${BOUNDARY}\r\n` +
          `Content-Length: ${body.byteLength}\r\n\r\n`,
      );
      socket.write(body, () => socket.end());
    });
    expect(answer).toMatch(/^HTTP\/1\.1 422 /);
    expect(JSON.parse(answer.slice(answer.indexOf('\r\n\r\n') + 4))).toMatchObject({
      code: 'validation-failed',
      detail: `at most ${MAX_IMPORT_FILES} files per import`,
    });
  });
});
