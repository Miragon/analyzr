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

/** The entity tags an `If-None-Match` names, `*` aside. */
function namedTags(ifNoneMatch: string): string {
  return ifNoneMatch
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t !== '*')
    .join(', ');
}

/** Whether an `If-None-Match` names `*`. */
function namesAny(ifNoneMatch: string | undefined): boolean {
  return ifNoneMatch?.split(',').some((t) => t.trim() === '*') ?? false;
}

/** The process network, its impact and its paths (M5 §3.5): three reads with an ETag. */
export function registerNetworkRoutes(app: App, useCases: UseCases): void {
  /**
   * The ETag an `If-None-Match` names when the project's seq is unchanged, else `null`: a 304
   * costs only the policy check and the project row, as the landscape's does. `*` matches only
   * an answer that exists (RFC 9110 §13.1.2), and whether a process exists takes the read: so `*`
   * gets its 304 after the read, and an unknown process its 404 (M5 §9 "S3" D14).
   */
  async function unchanged(
    actor: Actor,
    project: string,
    ifNoneMatch: string | undefined,
  ): Promise<string | null> {
    const tags = ifNoneMatch === undefined ? '' : namedTags(ifNoneMatch);
    if (tags === '') return null;
    const { lastSeq } = await useCases.getProject(actor, project);
    const etag = networkEtag(lastSeq);
    return matchesEtag(tags, etag) ? etag : null;
  }
  const headers = (seq: number) => ({ etag: networkEtag(seq), 'cache-control': CACHE_CONTROL });

  app.openapi(createRoute(apiRoutes.getProcessNetwork), async (c) => {
    const actor = requireActor(c);
    const { project } = c.req.valid('param');
    const ifNoneMatch = c.req.valid('header')['if-none-match'];
    const etag = await unchanged(actor, project, ifNoneMatch);
    if (etag !== null) return c.body(null, 304, { etag, 'cache-control': CACHE_CONTROL });
    const answer = await useCases.getProcessNetwork(actor, project, c.req.valid('query'));
    if (namesAny(ifNoneMatch)) return c.body(null, 304, headers(answer.seq));
    return c.json(answer, 200, headers(answer.seq));
  });

  app.openapi(createRoute(apiRoutes.getNetworkImpact), async (c) => {
    const actor = requireActor(c);
    const { project } = c.req.valid('param');
    const ifNoneMatch = c.req.valid('header')['if-none-match'];
    const etag = await unchanged(actor, project, ifNoneMatch);
    if (etag !== null) return c.body(null, 304, { etag, 'cache-control': CACHE_CONTROL });
    const answer = await useCases.getNetworkImpact(actor, project, c.req.valid('query'));
    if (namesAny(ifNoneMatch)) return c.body(null, 304, headers(answer.seq));
    return c.json(answer, 200, headers(answer.seq));
  });

  app.openapi(createRoute(apiRoutes.traceNetworkPaths), async (c) => {
    const actor = requireActor(c);
    const { project } = c.req.valid('param');
    const ifNoneMatch = c.req.valid('header')['if-none-match'];
    const etag = await unchanged(actor, project, ifNoneMatch);
    if (etag !== null) return c.body(null, 304, { etag, 'cache-control': CACHE_CONTROL });
    const answer = await useCases.traceNetworkPaths(actor, project, c.req.valid('query'));
    if (namesAny(ifNoneMatch)) return c.body(null, 304, headers(answer.seq));
    return c.json(answer, 200, headers(answer.seq));
  });
}
