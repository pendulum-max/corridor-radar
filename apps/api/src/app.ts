import crypto from "node:crypto";
import {
  aggregateRoutes,
  CompositeFxVenueAdapter,
  CompositeOracleAdapter,
  CORRIDORS,
  CROSS_CHAIN_BRIDGES,
  HorizonFxVenueAdapter,
  IndicativeOracleAdapter,
  OpenErApiOracleAdapter,
  PythOracleAdapter,
  ReflectorOracleAdapter,
  SEED_ANCHORS,
  SoroswapFxVenueAdapter,
  STABLECOIN_ASSETS,
  type AnchorProfile,
  type FxVenueAdapter,
  type LiveAnchorMetadata,
  type OracleAdapter,
  type ReliabilityMetrics,
} from "@corridor-radar/core";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import pinoHttp from "pino-http";
import client from "prom-client";
import { z } from "zod";
import type { EnvConfig } from "./config/env";
import type { CorridorRepository, RateAlert } from "./db/types";
import { createRateLimiter, requestIdMiddleware } from "./middleware";
import { assertSafeWebhookUrl } from "./security/ssrf";
import { logger } from "./utils/logger";

const sourceChainSchema = z.enum(["stellar", "base", "arbitrum", "ethereum", "polygon", "solana"]);
const sortSchema = z.enum(["best_value", "fastest", "most_reliable"]);

const createAlertSchema = z
  .object({
    fromCurrency: z.string().trim().min(2).max(10),
    toCurrency: z.string().trim().min(2).max(10),
    targetRate: z.number().positive(),
    webhookUrl: z.string().url(),
    secret: z.string().min(1).optional(),
  })
  .strict();

function redactAlert(alert: RateAlert) {
  return { ...alert, secret: alert.secret ? "[REDACTED]" : null };
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface AppDependencies {
  config: EnvConfig;
  repo: CorridorRepository;
  anchors?: readonly AnchorProfile[];
  fxVenue?: FxVenueAdapter;
  oracle?: OracleAdapter;
}

export function createDefaultFxVenue(config: EnvConfig): FxVenueAdapter {
  const horizon = new HorizonFxVenueAdapter(config.HORIZON_URL);
  if (!config.SOROSWAP_API_KEY) {
    return horizon;
  }
  return new CompositeFxVenueAdapter([
    new SoroswapFxVenueAdapter({
      apiKey: config.SOROSWAP_API_KEY,
      baseUrl: config.SOROSWAP_API_URL,
    }),
    horizon,
  ]);
}

export function createDefaultOracle(config: EnvConfig): OracleAdapter {
  return new CompositeOracleAdapter([
    new ReflectorOracleAdapter({
      endpointUrl: config.REFLECTOR_ORACLE_URL || undefined,
      sorobanRpcUrl: config.SOROBAN_RPC_URL || undefined,
      contractId: config.REFLECTOR_FX_CONTRACT_ID || undefined,
    }),
    new PythOracleAdapter(config.PYTH_HERMES_URL, 4_000, { throwOnMiss: true }),
    new OpenErApiOracleAdapter(config.OPEN_ER_API_URL),
    new IndicativeOracleAdapter(),
  ]);
}

export function createApp({
  config,
  repo,
  anchors,
  fxVenue,
  oracle,
}: AppDependencies): express.Express {
  const activeAnchors = anchors ?? SEED_ANCHORS;
  const activeVenue = fxVenue ?? createDefaultFxVenue(config);
  const activeOracle = oracle ?? createDefaultOracle(config);

  const app = express();
  const registry = new client.Registry();
  client.collectDefaultMetrics({ register: registry });

  const routeQueriesCounter = new client.Counter({
    name: "corridor_radar_route_queries_total",
    help: "Total route comparison queries served",
    labelNames: ["from", "to", "sort"] as const,
    registers: [registry],
  });

  app.disable("x-powered-by");
  app.use(requestIdMiddleware);
  app.use(helmet());
  app.use(cors());
  app.use(
    createRateLimiter({
      windowMs: config.RATE_LIMIT_WINDOW_MS,
      maxRequests: config.RATE_LIMIT_MAX_REQUESTS,
    }),
  );
  app.use(express.json({ limit: "128kb" }));
  app.use(pinoHttp({ logger, autoLogging: config.NODE_ENV !== "test" }));

  const requireApiKey = (req: Request, res: Response, next: NextFunction): void => {
    if (!config.API_KEY) {
      next();
      return;
    }
    const provided = req.header("x-api-key") ?? "";
    if (!provided || !safeEqual(provided, config.API_KEY)) {
      res.status(401).json({ success: false, error: "Unauthorized" });
      return;
    }
    next();
  };

  app.get("/api/v1/health/live", (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  });

  app.get("/api/v1/health/ready", (_req, res) => {
    const dbOk = repo.ping();
    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? "ready" : "degraded",
      checks: { database: dbOk ? "ok" : "error" },
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/metrics", async (_req, res) => {
    res.set("Content-Type", registry.contentType);
    res.send(await registry.metrics());
  });

  app.get("/api/v1/assets", (_req, res) => {
    res.json({
      success: true,
      data: {
        stablecoins: STABLECOIN_ASSETS,
        bridges: CROSS_CHAIN_BRIDGES,
      },
    });
  });

  app.get("/api/v1/corridors", (_req, res) => {
    res.json({ success: true, data: CORRIDORS });
  });

  app.get("/api/v1/routes", async (req, res, next) => {
    const from = typeof req.query.from === "string" ? req.query.from.toUpperCase() : "USD";
    const to = typeof req.query.to === "string" ? req.query.to.toUpperCase() : "NGN";
    const amount = req.query.amount ? Number(req.query.amount) : 200;
    const sourceChainParsed = req.query.sourceChain
      ? sourceChainSchema.safeParse(req.query.sourceChain)
      : sourceChainSchema.safeParse("stellar");
    const sortParsed = req.query.sort
      ? sortSchema.safeParse(req.query.sort)
      : sortSchema.safeParse("best_value");

    if (!Number.isFinite(amount) || amount <= 0) {
      res.status(400).json({ success: false, error: "amount must be a positive number" });
      return;
    }
    if (!sourceChainParsed.success) {
      res.status(400).json({ success: false, error: "Invalid sourceChain" });
      return;
    }
    if (!sortParsed.success) {
      res.status(400).json({ success: false, error: "Invalid sort mode" });
      return;
    }

    try {
      const reliabilityByAnchor = new Map<string, ReliabilityMetrics>();
      for (const anchor of activeAnchors) {
        reliabilityByAnchor.set(
          anchor.id,
          repo.getReliabilityMetrics(anchor.id, anchor.baselineReliability),
        );
      }
      const liveMetadataByAnchor = new Map<string, LiveAnchorMetadata>(
        repo.listAnchorMetadata().map((m) => [m.anchorId, m]),
      );

      const routes = await aggregateRoutes(
        {
          from,
          to,
          amount,
          sourceChain: sourceChainParsed.data,
          sort: sortParsed.data,
        },
        {
          anchors: activeAnchors,
          oracle: activeOracle,
          fxVenue: activeVenue,
          reliabilityByAnchor,
          liveMetadataByAnchor,
        },
      );

      routeQueriesCounter.inc({ from, to, sort: sortParsed.data });
      res.json({
        success: true,
        meta: {
          from,
          to,
          amount,
          sourceChain: sourceChainParsed.data,
          sort: sortParsed.data,
          count: routes.length,
          generatedAt: new Date().toISOString(),
        },
        data: routes,
      });
    } catch (err) {
      next(err);
    }
  });

  app.get("/api/v1/anchors", (_req, res) => {
    const anchors = activeAnchors.map((anchor) => ({
      ...anchor,
      reliability: repo.getReliabilityMetrics(anchor.id, anchor.baselineReliability),
    }));
    res.json({ success: true, data: anchors });
  });

  app.get("/api/v1/anchors/:id", (req, res) => {
    const anchor = activeAnchors.find((a) => a.id === String(req.params.id));
    if (!anchor) {
      res.status(404).json({ success: false, error: "Anchor not found" });
      return;
    }
    res.json({
      success: true,
      data: {
        ...anchor,
        reliability: repo.getReliabilityMetrics(anchor.id, anchor.baselineReliability),
        probes: repo.listProbes(anchor.id, 20),
      },
    });
  });

  app.get("/api/v1/history", (req, res) => {
    const corridorId = typeof req.query.corridor === "string" ? req.query.corridor : undefined;
    const anchorId = typeof req.query.anchorId === "string" ? req.query.anchorId : undefined;
    const days = req.query.days ? Number(req.query.days) : 30;
    const history = repo.listQuoteHistory({
      corridorId,
      anchorId,
      days: Number.isFinite(days) && days > 0 ? Math.min(365, days) : 30,
      limit: 120,
    });
    res.json({ success: true, data: history });
  });

  app.get("/api/v1/anchors/:id/history", (req, res) => {
    const anchorId = String(req.params.id);
    const anchor = activeAnchors.find((a) => a.id === anchorId);
    if (!anchor) {
      res.status(404).json({ success: false, error: "Anchor not found" });
      return;
    }
    const days = req.query.days ? Number(req.query.days) : 30;
    const safeDays = Number.isFinite(days) && days > 0 ? Math.min(365, days) : 30;
    res.json({
      success: true,
      data: {
        anchorId,
        days: safeDays,
        reliability: repo.getReliabilityMetrics(anchor.id, anchor.baselineReliability),
        probes: repo.listProbes(anchorId, 60),
        quotes: repo.listQuoteHistory({ anchorId, days: safeDays, limit: 120 }),
      },
    });
  });

  app.get("/api/v1/alerts", (_req, res) => {
    res.json({ success: true, data: repo.listAlerts().map(redactAlert) });
  });

  app.post("/api/v1/alerts", requireApiKey, async (req, res, next) => {
    const parsed = createAlertSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        error: "Invalid alert payload",
        details: parsed.error.issues,
      });
      return;
    }
    try {
      await assertSafeWebhookUrl(parsed.data.webhookUrl, config.ALLOW_PRIVATE_WEBHOOKS);
    } catch (err) {
      res.status(400).json({
        success: false,
        error: err instanceof Error ? err.message : "Invalid webhook URL",
      });
      return;
    }
    try {
      const alert = repo.createAlert(parsed.data);
      res.status(201).json({ success: true, data: redactAlert(alert) });
    } catch (err) {
      next(err);
    }
  });

  app.delete("/api/v1/alerts/:id", requireApiKey, (req, res) => {
    const deleted = repo.deleteAlert(String(req.params.id));
    if (!deleted) {
      res.status(404).json({ success: false, error: "Alert not found" });
      return;
    }
    res.status(204).send();
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    logger.error({ err }, "Unhandled API error");
    res.status(500).json({ success: false, error: "Internal server error" });
  });

  return app;
}
