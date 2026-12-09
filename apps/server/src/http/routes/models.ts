import { createRoute } from '@hono/zod-openapi';
import {
  MAX_IMPORT_BYTES,
  MAX_IMPORT_FILES,
  MAX_MANIFEST_BYTES,
  MAX_MODEL_BYTES,
  apiRoutes,
} from '@analyzr/contracts';
import { bodyLimit } from 'hono/body-limit';

import { DomainError } from '../../domain/errors.ts';
import type { UploadFile, UseCases } from '../../domain/use-cases/index.ts';
import { requireActor, type App } from '../context.ts';
import { readMultipart } from '../multipart.ts';
import { problemResponse } from '../problem.ts';
import { toHonoPath } from './not-implemented.ts';

const XML_TYPES = ['application/xml', 'text/xml'];
/** Multipart framing on top of the 25 MB of file content. */
const MULTIPART_OVERHEAD = 1024 * 1024;
/**
 * Parts of an import at most (owner decision 39): its files, its manifest,
 * and a few a client may add that are not read.
 */
const MAX_IMPORT_PARTS = MAX_IMPORT_FILES + 1 + 13;

/** `finanzen/mahnwesen` + `rev_01…` → `finanzen-mahnwesen.rev_01….bpmn` (model keys are ASCII slugs). */
export function downloadName(modelKey: string, revisionId: string): string {
  return `${modelKey.replaceAll('/', '-')}.${revisionId}.bpmn`;
}

function mediaType(header: string | undefined): string {
  return (header ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

/**
 * Raw-body and multipart routes are registered without their body schema:
 * `@hono/zod-openapi` would validate multipart parts as strings, and XML is
 * read as bytes here. The OpenAPI document still comes from the contracts.
 */
const putModelRoute = createRoute({
  ...apiRoutes.putModelByKey,
  request: {
    params: apiRoutes.putModelByKey.request.params,
    query: apiRoutes.putModelByKey.request.query,
    headers: apiRoutes.putModelByKey.request.headers,
  },
});
const importModelsRoute = createRoute({
  ...apiRoutes.importModels,
  request: {
    params: apiRoutes.importModels.request.params,
    query: apiRoutes.importModels.request.query,
  },
});

const BASE64URL = /^[A-Za-z0-9_-]*={0,2}$/;

/**
 * The bytes of the `Analyzr-Manifest` header of a PUT (M6 S2a): base64url
 * (the standard alphabet is read too) of the manifest's UTF-8 JSON.
 *
 * @throws {DomainError} `validation-failed` with `reason: 'invalid-manifest'`
 */
function manifestHeaderBytes(header: string): Uint8Array {
  const value = header.trim();
  if (!BASE64URL.test(value.replaceAll('+', '-').replaceAll('/', '_'))) {
    throw new DomainError(
      'validation-failed',
      'invalid manifest: the Analyzr-Manifest header is no base64url',
      { reason: 'invalid-manifest' },
    );
  }
  return new Uint8Array(Buffer.from(value, 'base64url'));
}

/**
 * The bytes of an import's `manifest` part (M6 S2a), a text field or a
 * file; `undefined` without one.
 *
 * @throws {DomainError} `validation-failed` for several manifest parts or one too large
 */
async function manifestPartBytes(
  part: string | File | (string | File)[] | undefined,
): Promise<Uint8Array | undefined> {
  if (part === undefined) return undefined;
  if (Array.isArray(part)) {
    if (part.length !== 1 || part[0] === undefined) {
      throw new DomainError('validation-failed', 'at most one `manifest` part per import', {
        reason: 'invalid-manifest',
      });
    }
    return manifestPartBytes(part[0]);
  }
  const bytes =
    typeof part === 'string'
      ? new TextEncoder().encode(part)
      : new Uint8Array(await part.arrayBuffer());
  if (bytes.byteLength > MAX_MANIFEST_BYTES) {
    throw new DomainError(
      'validation-failed',
      `invalid manifest: at most ${MAX_MANIFEST_BYTES} bytes`,
      { reason: 'invalid-manifest' },
    );
  }
  return bytes;
}

/** Models, revisions, upload and import (CONCEPT §5). */
export function registerModelRoutes(app: App, useCases: UseCases): void {
  app.use(
    toHonoPath(apiRoutes.putModelByKey.path),
    bodyLimit({
      maxSize: MAX_MODEL_BYTES,
      onError: () =>
        problemResponse('payload-too-large', `a model may have at most ${MAX_MODEL_BYTES} bytes`),
    }),
  );

  app.openapi(createRoute(apiRoutes.listModels), async (c) => {
    const { project } = c.req.valid('param');
    return c.json(await useCases.listModels(requireActor(c), project, c.req.valid('query')), 200);
  });

  app.openapi(createRoute(apiRoutes.getModel), async (c) => {
    const { project, model } = c.req.valid('param');
    return c.json(await useCases.getModel(requireActor(c), project, model), 200);
  });

  app.openapi(createRoute(apiRoutes.deleteModel), async (c) => {
    const { project, model } = c.req.valid('param');
    await useCases.deleteModel(requireActor(c), project, model);
    return c.body(null, 204);
  });

  app.openapi(putModelRoute, async (c) => {
    const actor = requireActor(c);
    const { project, key } = c.req.valid('param');
    if (!XML_TYPES.includes(mediaType(c.req.header('content-type')))) {
      throw new DomainError(
        'unsupported-media-type',
        'send the BPMN as application/xml or text/xml',
      );
    }
    const header = c.req.valid('header')['analyzr-manifest'];
    const manifest = header === undefined ? undefined : manifestHeaderBytes(header);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const dryRun = c.req.valid('query').dryRun === 'true';
    const result = await useCases.putModel(actor, project, key, bytes, {
      ...(manifest === undefined ? {} : { manifest }),
      dryRun,
    });
    // A dry run creates nothing: 200 also for a would-be new model.
    if ('dryRun' in result) return c.json(result, 200);
    return c.json(result, result.outcome === 'created' ? 201 : 200);
  });

  app.openapi(createRoute(apiRoutes.listRevisions), async (c) => {
    const { project, model } = c.req.valid('param');
    return c.json(
      await useCases.listRevisions(requireActor(c), project, model, c.req.valid('query')),
      200,
    );
  });

  app.openapi(createRoute(apiRoutes.getRevisionContent), async (c) => {
    const { project, model, revision } = c.req.valid('param');
    const content = await useCases.getRevisionContent(requireActor(c), project, model, revision);
    // Uploaded bytes, verbatim: never rendered by a browser on the analyzr
    // origin (an XHTML <script> in the XML would run as the owner). The
    // download, nosniff and the sandbox CSP (securityHeaders) keep it inert.
    return c.body(new Uint8Array(content.bytes), 200, {
      'content-type': 'application/xml',
      'content-disposition': `attachment; filename="${downloadName(content.modelKey, revision)}"`,
      'cache-control': 'private, no-store',
    });
  });

  app.openapi(createRoute(apiRoutes.getRevisionFacts), async (c) => {
    const { project, model, revision } = c.req.valid('param');
    return c.json(await useCases.getRevisionFacts(requireActor(c), project, model, revision), 200);
  });

  app.openapi(importModelsRoute, async (c) => {
    const actor = requireActor(c);
    const { project } = c.req.valid('param');
    if (mediaType(c.req.header('content-type')) !== 'multipart/form-data') {
      throw new DomainError('unsupported-media-type', 'send the files as multipart/form-data');
    }
    // owner decision 39: bytes and parts counted as the body arrives, the rest unread past a limit
    const form = await readMultipart(c.req.raw, {
      maxBytes: MAX_IMPORT_BYTES + MULTIPART_OVERHEAD,
      maxFiles: MAX_IMPORT_FILES,
      maxParts: MAX_IMPORT_PARTS,
      tooLarge: `an import may have at most ${MAX_IMPORT_BYTES} bytes`,
    });
    const parts = [...form.getAll('files'), ...form.getAll('files[]')];
    if (parts.length > MAX_IMPORT_FILES) {
      throw new DomainError('validation-failed', `at most ${MAX_IMPORT_FILES} files per import`);
    }
    const files: UploadFile[] = [];
    for (const part of parts) {
      if (typeof part === 'string') {
        throw new DomainError('validation-failed', 'every `files` part must be a file');
      }
      files.push({ path: part.name, bytes: new Uint8Array(await part.arrayBuffer()) });
    }
    const manifests = form.getAll('manifest');
    const manifest = await manifestPartBytes(manifests.length === 0 ? undefined : manifests);
    return c.json(
      await useCases.importFiles(actor, project, files, {
        ...(manifest === undefined ? {} : { manifest }),
        dryRun: c.req.valid('query').dryRun === 'true',
      }),
      200,
    );
  });

  app.openapi(createRoute(apiRoutes.getModelDeletionImpact), async (c) => {
    const { project, model } = c.req.valid('param');
    return c.json(await useCases.getModelDeletionImpact(requireActor(c), project, model), 200);
  });

  app.openapi(createRoute(apiRoutes.listExternalIds), async (c) => {
    const { project } = c.req.valid('param');
    return c.json(
      await useCases.listExternalIds(requireActor(c), project, c.req.valid('query')),
      200,
    );
  });
}
