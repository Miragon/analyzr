// analyzr server entry point: `node src/main.ts` (Node 24 strips the types).
import { serve } from '@hono/node-server';

import { createAnalyzrApp } from './app.ts';
import { loadOrCreateOwnerKey } from './auth/owner-key.ts';
import { isLoopbackHost, loadConfig } from './config.ts';
import { createDatabase } from './db/client.ts';
import { runMigrations } from './db/migrate.ts';
import { ANALYZR_VERSION } from './version.ts';

let config;
let ownerKey: string | null = null;
try {
  config = loadConfig();
  if (config.ownerKeyFile) {
    const loaded = await loadOrCreateOwnerKey(config.ownerKeyFile);
    ownerKey = loaded.key;
    console.log(
      `owner key: ${config.ownerKeyFile} (${loaded.created ? 'created' : 'existing'}; the analyzr CLI on this machine reads it)`,
    );
  }
} catch (err) {
  console.error(`analyzr: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

if (config.demo) {
  console.log(
    `read-only demo (ANALYZR_DEMO=readonly): public origins ${config.demo.publicOrigins.join(', ')}; ` +
      'every write answers 403 demo-readonly, MCP is off, sessions are viewers; ' +
      `legal links: imprint ${config.demo.imprintUrl ?? 'none'}, privacy ${config.demo.privacyUrl ?? 'none'}`,
  );
} else if (!isLoopbackHost(config.host)) {
  console.warn(
    `WARNING: local mode listens on ${config.host} (ANALYZR_ALLOW_NON_LOOPBACK=1). Anyone who reaches ` +
      'this port can act as the owner; publish it on 127.0.0.1 only (e.g. -p 127.0.0.1:7400:7400).',
  );
}

const database = createDatabase(config.databaseUrl);

if (config.migrateOnStart) {
  await runMigrations(database.db);
}

const { app, useCases } = createAnalyzrApp({ config, database, ownerKey });

if (config.demo) {
  // The demo's database is read-only (the third write barrier): nothing is
  // queued, the role must be read-only by default, and the visitor must exist.
  try {
    const { rows } = await database.pool.query<{ default_transaction_read_only: string }>(
      'SHOW default_transaction_read_only',
    );
    if (rows[0]?.default_transaction_read_only !== 'on') {
      throw new Error(
        'ANALYZR_DEMO=readonly needs a read-only database role (default_transaction_read_only = on); ' +
          'connect as the role apps/server/src/demo-bootstrap.ts creates',
      );
    }
    await useCases.demoVisitorActor('analyzr-web');
  } catch (err) {
    console.error(`analyzr: ${err instanceof Error ? err.message : String(err)}`);
    await database.close();
    process.exit(1);
  }
} else {
  // Chains that predate the placement pipeline (migration 0008) get their first placement task.
  try {
    const queued = await useCases.queueFirstPlacementTasks();
    if (queued > 0) console.log(`queued the first placement task of ${queued} value chain(s)`);
  } catch (err) {
    console.error(
      `analyzr: could not queue first placement tasks: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  for (const [what, run] of [
    // Notes written before M6 S5b (migration 0025) have the pairs they concern judged again.
    ['what earlier notes concern', () => useCases.requeueNotedPairs()],
    // The release of M6 S7 (migration 0028) has everything judged once under its procedures.
    ['every model and value chain for the new procedures', () => useCases.offerRelease()],
  ] as const) {
    try {
      const { done, failed } = await run();
      if (done > 0) console.log(`queued ${what} in ${done} project(s)`);
      for (const { projectId, error } of failed) {
        console.error(
          `analyzr: could not queue ${what} in ${projectId}, the next start tries again: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    } catch (err) {
      console.error(
        `analyzr: could not queue ${what}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  const host = info.family === 'IPv6' ? `[${info.address}]` : info.address;
  console.log(
    `analyzr ${ANALYZR_VERSION} listening on http://${host}:${info.port} (auth: ${config.authMode}${config.demo ? ', read-only demo' : ''})`,
  );
  if (!config.webDist) {
    console.log(`web UI not built; serving ${config.demo ? 'the API' : 'API and MCP'} only`);
  }
});

let stopping = false;

if (!config.demo) {
  // Models stored before migration 0029 are read once more, for the names of their empty pools and
  // subprocesses (M6 §3.12). Beside the requests: a large project takes seconds, and until then its
  // questions only lack those names.
  useCases.readEmptyBoxes().then(
    ({ revisions, projects, failed }) => {
      if (revisions > 0) {
        console.log(
          `read ${revisions} stored model(s) in ${projects} project(s) for their empty boxes`,
        );
      }
      if (stopping) return; // the next start reads what this one no longer could
      for (const { projectId, modelKey, error } of failed) {
        console.error(
          `analyzr: could not read the empty boxes of ${modelKey ?? 'the models'} in ${projectId}, the next start tries again: ${error}`,
        );
      }
    },
    (err: unknown) => {
      if (stopping) return;
      console.error(
        `analyzr: could not read the stored models for their empty boxes: ${err instanceof Error ? err.message : String(err)}`,
      );
    },
  );
}

function shutdown(signal: string): void {
  if (stopping) return;
  stopping = true;
  console.log(`${signal}: shutting down`);
  // Waiting long-polls answer at once instead of holding the shutdown up.
  void database.notifier.close();
  server.close(() => {
    void database.close().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
