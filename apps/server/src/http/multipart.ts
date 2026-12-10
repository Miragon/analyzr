/**
 * The body of an import (`multipart/form-data`), read as it arrives (owner
 * decision 39, „Anfragegrenzen“): its bytes and its parts are counted while
 * it streams, and past a limit (too many bytes, more than
 * `MAX_IMPORT_FILES` file parts, a second `manifest`, too many parts in all)
 * the request is refused at once, without reading the rest. Only then is
 * the read body parsed as form data (undici's parser, which the part count
 * here does not replace: its count of the parts stays the authority).
 */
import type { ReadableStreamDefaultReader } from 'node:stream/web';

import { DomainError } from '../domain/errors.ts';

/** The limits of {@link readMultipart}. */
export interface MultipartLimits {
  /** Bytes the body may have at most (framing included). */
  maxBytes: number;
  /** `files` (or `files[]`) parts at most. */
  maxFiles: number;
  /** Parts of any name at most. */
  maxParts: number;
  /** The detail of the 413 past {@link maxBytes}. */
  tooLarge: string;
}

/** The header block of one part may have at most so many bytes. */
const MAX_PART_HEADER_BYTES = 16 * 1024;

const CRLF = Buffer.from('\r\n');
const HEADER_END = Buffer.from('\r\n\r\n');

/** The form-data name of a part's header block (`Content-Disposition`), if any. */
function partName(header: string): string | undefined {
  const disposition = /^content-disposition:(.*)$/im.exec(header)?.[1];
  if (disposition === undefined) return undefined;
  const match = /;\s*name\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]+))/i.exec(disposition);
  return match?.[1] ?? match?.[2];
}

/** The boundary of a `multipart/form-data` content type, if it names one. */
export function multipartBoundary(contentType: string | undefined): string | undefined {
  const match = /;\s*boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(contentType ?? '');
  const boundary = match?.[1] ?? match?.[2];
  return boundary !== undefined && boundary.length > 0 && boundary.length <= 70
    ? boundary
    : undefined;
}

/**
 * Counts the parts of a multipart body chunk by chunk: each delimiter
 * (`CRLF--boundary`, the body's first without its CRLF) opens a part whose
 * header block names it; the closing delimiter (`--boundary--`) ends the
 * count.
 */
export class PartCounter {
  files = 0;
  manifests = 0;
  parts = 0;
  private readonly delimiter: Buffer;
  private readonly limits: Pick<MultipartLimits, 'maxFiles' | 'maxParts'>;
  /** The bytes kept from the last chunk: a delimiter or a header block may span chunks. */
  private carry: Buffer = CRLF;
  /** After a delimiter: its part's header block is being read. */
  private inHeader = false;
  private closed = false;

  constructor(boundary: string, limits: Pick<MultipartLimits, 'maxFiles' | 'maxParts'>) {
    this.delimiter = Buffer.from(`\r\n--${boundary}`);
    this.limits = limits;
  }

  /**
   * Counts the parts `chunk` opens.
   *
   * @throws {DomainError} `validation-failed` past a limit
   */
  push(chunk: Uint8Array): void {
    if (this.closed) return;
    const buf = this.carry.length === 0 ? Buffer.from(chunk) : Buffer.concat([this.carry, chunk]);
    let pos = 0;
    for (;;) {
      if (this.inHeader) {
        if (buf.length < pos + 2) {
          this.carry = Buffer.from(buf.subarray(pos));
          return;
        }
        // `--` right after the boundary: the closing delimiter, nothing after it counts
        if (buf[pos] === 0x2d && buf[pos + 1] === 0x2d) {
          this.closed = true;
          this.carry = Buffer.alloc(0);
          return;
        }
        const end = buf.indexOf(HEADER_END, pos);
        if (end < 0) {
          this.carry = Buffer.from(buf.subarray(pos));
          if (this.carry.length > MAX_PART_HEADER_BYTES + this.delimiter.length) {
            throw new DomainError(
              'validation-failed',
              `the header of a part may have at most ${MAX_PART_HEADER_BYTES} bytes`,
            );
          }
          return;
        }
        const header = buf.subarray(pos, end).toString('latin1');
        this.inHeader = false;
        pos = end + HEADER_END.length;
        this.part(partName(header));
        continue;
      }
      const at = buf.indexOf(this.delimiter, pos);
      if (at < 0) {
        // keep what may be the start of a delimiter
        this.carry = Buffer.from(
          buf.subarray(Math.max(pos, buf.length - (this.delimiter.length - 1))),
        );
        return;
      }
      pos = at + this.delimiter.length;
      this.inHeader = true;
    }
  }

  private part(name: string | undefined): void {
    this.parts++;
    if (name === 'files' || name === 'files[]') this.files++;
    if (name === 'manifest') this.manifests++;
    if (this.files > this.limits.maxFiles) {
      throw new DomainError(
        'validation-failed',
        `at most ${this.limits.maxFiles} files per import`,
      );
    }
    if (this.manifests > 1) {
      throw new DomainError('validation-failed', 'at most one `manifest` part per import', {
        reason: 'invalid-manifest',
      });
    }
    if (this.parts > this.limits.maxParts) {
      throw new DomainError(
        'validation-failed',
        `at most ${this.limits.maxParts} parts per import (${this.limits.maxFiles} files and one manifest)`,
      );
    }
  }
}

/**
 * Reads a `multipart/form-data` request as it arrives, counting its bytes
 * and parts ({@link PartCounter}); past a limit it stops reading (the rest
 * of the body is never buffered), releases the body without cancelling it,
 * and throws. Then parses the body read.
 *
 * @throws {DomainError} `payload-too-large` past `maxBytes` (from `Content-Length` before
 *   reading, or while reading), `validation-failed` past a part limit or for a body that is
 *   no form data
 */
export async function readMultipart(request: Request, limits: MultipartLimits): Promise<FormData> {
  const contentType = request.headers.get('content-type') ?? '';
  const boundary = multipartBoundary(contentType);
  if (boundary === undefined) {
    throw new DomainError('validation-failed', 'the multipart body names no boundary');
  }
  const declared = Number(request.headers.get('content-length') ?? Number.NaN);
  if (Number.isFinite(declared) && declared > limits.maxBytes) {
    throw new DomainError('payload-too-large', limits.tooLarge);
  }
  const counter = new PartCounter(boundary, limits);
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  const reader: ReadableStreamDefaultReader<Uint8Array> | undefined = request.body?.getReader();
  if (reader !== undefined) {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > limits.maxBytes) throw new DomainError('payload-too-large', limits.tooLarge);
        counter.push(value);
        chunks.push(value);
      }
    } catch (err) {
      // The rest is not read, and the body is left to its owner, never cancelled: the
      // server's adapter (@hono/node-server) discards or closes after the answer, and a
      // cancel stops nothing there (its body stream has no cancel), while a body undici
      // made from a FormData (an in-process request) went on to enqueue after a cancel in
      // Node 24.21 and threw an unhandled rejection (CI of PR #46).
      reader.releaseLock();
      throw err;
    }
  }
  try {
    return await new Response(Buffer.concat(chunks), {
      headers: { 'content-type': contentType },
    }).formData();
  } catch {
    throw new DomainError('validation-failed', 'the body is no valid multipart/form-data');
  }
}
