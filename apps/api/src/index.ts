import { createApp, createDefaultFxVenue, createDefaultOracle } from "./app";
import { loadAnchorRegistry } from "./config/anchors";
import { env } from "./config/env";
import { SqliteRepository } from "./db/sqlite";
import { logger } from "./utils/logger";
import { AnchorProber } from "./worker/prober";

if (env.DB_DRIVER === "postgres") {
  logger.error(
    "DB_DRIVER=postgres is not yet wired into the default synchronous bootstrap. Use DB_DRIVER=sqlite, or integrate the async PostgresRepository from apps/api/src/db/postgres.ts directly.",
  );
  process.exit(1);
}

const anchors = loadAnchorRegistry(env.ANCHORS_CONFIG_PATH || undefined);
const repo = new SqliteRepository(env.SQLITE_PATH);
const oracle = createDefaultOracle(env);
const fxVenue = createDefaultFxVenue(env);
const prober = new AnchorProber(repo, {
  intervalMs: env.PROBE_INTERVAL_MS,
  anchors,
  oracle,
  fxVenue,
  allowPrivateWebhooks: env.ALLOW_PRIVATE_WEBHOOKS,
});
const app = createApp({ config: env, repo, anchors, oracle, fxVenue });

const server = app.listen(env.PORT, () => {
  logger.info(
    { port: env.PORT, dbDriver: env.DB_DRIVER, horizonUrl: env.HORIZON_URL },
    "corridor-radar API listening",
  );
  if (env.NODE_ENV !== "test") {
    prober.start();
  }
});

function shutdown(signal: string): void {
  logger.info({ signal }, "Shutting down gracefully");
  prober.stop();
  server.close(() => {
    repo.close();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
