import { createRoute } from '@hono/zod-openapi';
import { apiRoutes } from '@analyzr/contracts';

import type { Actor } from '../../domain/actor.ts';
import type { UseCases } from '../../domain/use-cases/index.ts';
import { NETWORK_VERSION } from '../../domain/use-cases/network.ts';
import { requireActor, type App } from '../context.ts';
import { matchesEtag } from '../etag.ts';

/**
 * `"s<seq>-n<NETWORK_VERSION>"` (M5 §2.8): the network changes with the project's event seq, and
 * a deploy that changes the projection changes the version, so a client's cached answer misses.
 */
export function networkEtag(seq: number): string {
  return `"s${seq}-n${NETWORK_VERSION}"`;
}

/** No `no-store`: nothing waits for a pass, so every answer may be kept and revalidated. */
const CACHE_CONTROL = 'no-cache';

/** The process network, its impact and its paths (M5 §3.5): three reads with an ETag. */
export function registerNetworkRoutes(app: App, useCases: UseCases): void {
  /**
   * The ETag an `If-None-Match` names when the project's seq is unchanged, else `null`: a 304
   * costs only the policy check and the project row, as the landscape's does.
   */
  async function unchanged(
    actor: Actor,
    project: string,
    ifNoneMatch: string | undefined,
  ): Promise<string | null> {
    if (!ifNoneMatch) return null;
    const { lastSeq } = await useCases.getProject(actor, project);
    const etag = networkEtag(lastSeq);
    return matchesEtag(ifNoneMatch, etag) ? etag : null;
  }
  const headers = (seq: number) => ({ etag: networkEtag(seq), 'cache-control': CACHE_CONTROL });

  app.openapi(createRoute(apiRoutes.getProcessNetwork), async (c) => {
    const actor = requireActor(c);
    const { project } = c.req.valid('param');
    const etag = await unchanged(actor, project, c.req.valid('header')['if-none-match']);
    if (etag !== null) return c.body(null, 304, { etag, 'cache-control': CACHE_CONTROL });
    const answer = await useCases.getProcessNetwork(actor, project, c.req.valid('query'));
    return c.json(answer, 200, headers(answer.seq));
  });

  app.openapi(createRoute(apiRoutes.getNetworkImpact), async (c) => {
    const actor = requireActor(c);
    const { project } = c.req.valid('param');
    const etag = await unchanged(actor, project, c.req.valid('header')['if-none-match']);
    if (etag !== null) return c.body(null, 304, { etag, 'cache-control': CACHE_CONTROL });
    const answer = await useCases.getNetworkImpact(actor, project, c.req.valid('query'));
    return c.json(answer, 200, headers(answer.seq));
  });

  app.openapi(createRoute(apiRoutes.traceNetworkPaths), async (c) => {
    const actor = requireActor(c);
    const { project } = c.req.valid('param');
    const etag = await unchanged(actor, project, c.req.valid('header')['if-none-match']);
    if (etag !== null) return c.body(null, 304, { etag, 'cache-control': CACHE_CONTROL });
    const answer = await useCases.traceNetworkPaths(actor, project, c.req.valid('query'));
    return c.json(answer, 200, headers(answer.seq));
  });
}
