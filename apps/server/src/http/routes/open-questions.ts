import { createRoute } from '@hono/zod-openapi';
import { MAX_ANSWER_SHEET_BODY_BYTES, apiRoutes } from '@analyzr/contracts';
import { bodyLimit } from 'hono/body-limit';

import type { UseCases } from '../../domain/use-cases/index.ts';
import { requireActor, type App } from '../context.ts';
import { problemResponse } from '../problem.ts';
import { toHonoPath } from './not-implemented.ts';

/**
 * Open questions, their export (M6 §4.4), their notes (M6 §4.5 S5a, §4.8 b),
 * their actions and the outside mark's withdrawal (M6 §4.8, S5c-1).
 */
export function registerOpenQuestionRoutes(app: App, useCases: UseCases): void {
  app.openapi(createRoute(apiRoutes.listOpenQuestions), async (c) => {
    const { project } = c.req.valid('param');
    const page = await useCases.listOpenQuestions(requireActor(c), project, c.req.valid('query'));
    // Read without the candidates the server was too busy for: kept by no one (blind review 14).
    if (page.candidatesUnavailable === 'server-busy') c.header('cache-control', 'no-store');
    return c.json(page, 200);
  });

  app.openapi(createRoute(apiRoutes.exportOpenQuestions), async (c) => {
    const { project } = c.req.valid('param');
    const out = await useCases.exportOpenQuestions(requireActor(c), project, c.req.valid('query'));
    // A download: model and agent texts inside stay inert (nosniff and the sandbox CSP
    // of securityHeaders apply as to every response).
    return c.body(out.body, 200, {
      'content-type': out.contentType,
      'content-disposition': `attachment; filename="${out.filename}"`,
      'cache-control': 'private, no-store',
      ...(out.candidatesUnavailable === undefined
        ? {}
        : { 'analyzr-candidates-unavailable': out.candidatesUnavailable }),
    });
  });

  app.openapi(createRoute(apiRoutes.answerOpenQuestion), async (c) => {
    const { project, question } = c.req.valid('param');
    const result = await useCases.answerOpenQuestion(
      requireActor(c),
      project,
      question,
      c.req.valid('json'),
    );
    return c.json(result, result.result === 'recorded' ? 201 : 200);
  });

  app.openapi(createRoute(apiRoutes.actOnOpenQuestion), async (c) => {
    const { project, question } = c.req.valid('param');
    const result = await useCases.actOnOpenQuestion(
      requireActor(c),
      project,
      question,
      c.req.valid('json'),
    );
    return c.json(result, result.result === 'applied' ? 201 : 200);
  });

  app.openapi(createRoute(apiRoutes.withdrawOpenQuestionAnswer), async (c) => {
    const { project, question, answer } = c.req.valid('param');
    const result = await useCases.withdrawOpenQuestionAnswer(
      requireActor(c),
      project,
      question,
      answer,
    );
    return c.json(result, result.result === 'withdrawn' ? 201 : 200);
  });

  app.use(
    toHonoPath(apiRoutes.answerOpenQuestions.path),
    bodyLimit({
      maxSize: MAX_ANSWER_SHEET_BODY_BYTES,
      onError: () =>
        problemResponse(
          'payload-too-large',
          `the answers of a sheet may have at most ${MAX_ANSWER_SHEET_BODY_BYTES} bytes per call`,
        ),
    }),
  );

  app.openapi(createRoute(apiRoutes.answerOpenQuestions), async (c) => {
    const { project } = c.req.valid('param');
    const { dryRun } = c.req.valid('query');
    return c.json(
      await useCases.answerOpenQuestions(requireActor(c), project, c.req.valid('json'), {
        dryRun: dryRun === 'true',
      }),
      200,
    );
  });
}
