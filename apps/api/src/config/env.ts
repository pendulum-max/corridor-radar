import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3030),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  DB_DRIVER: z.enum(["sqlite", "postgres"]).default("sqlite"),
  SQLITE_PATH: z.string().default("./data/corridor-radar.db"),
  DATABASE_URL: z.string().optional().default(""),
  HORIZON_URL: z.string().default("https://horizon.stellar.org"),
  PYTH_HERMES_URL: z.string().optional().default("https://hermes.pyth.network"),
  REFLECTOR_ORACLE_URL: z.string().optional().default(""),
  ANCHORS_CONFIG_PATH: z.string().optional().default(""),
  ALLOW_PRIVATE_WEBHOOKS: z
    .string()
    .optional()
    .transform((v) => v?.toLowerCase() === "true" || v === "1"),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60_000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().min(1).default(120),
  PROBE_INTERVAL_MS: z.coerce.number().int().min(10_000).default(300_000),
  API_KEY: z.string().optional().default(""),
});

export type EnvConfig = z.infer<typeof envSchema>;

export function loadEnv(raw: NodeJS.ProcessEnv = process.env): EnvConfig {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `Invalid environment configuration: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    );
  }
  return parsed.data;
}

export const env = loadEnv();
