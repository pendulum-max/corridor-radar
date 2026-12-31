import { IndicativeOracleAdapter, type FxVenueAdapter } from "@corridor-radar/core";
import request from "supertest";
import { createApp } from "../src/app";
import { loadEnv } from "../src/config/env";
import { POSTGRES_MIGRATION_SQL, PostgresRepository, type PgPoolLike } from "../src/db/postgres";
import { assertSafeWebhookUrl } from "../src/security/ssrf";
import { SqliteRepository } from "../src/db/sqlite";

const noopFxVenue: FxVenueAdapter = {
  venue: "horizon",
  getQuote: async () => null,
};

function buildTestServer(apiKey = "") {
  const config = loadEnv({ NODE_ENV: "test", API_KEY: apiKey, SQLITE_PATH: ":memory:" });
  const repo = new SqliteRepository(":memory:");
  const app = createApp({
    config,
    repo,
    oracle: new IndicativeOracleAdapter(),
    fxVenue: noopFxVenue,
  });
  return { app, repo };
}

describe("@corridor-radar/api", () => {
  it("serves health, assets, corridors, ranked routes, anchors, and metrics", async () => {
    const { app, repo } = buildTestServer();
    try {
      expect((await request(app).get("/api/v1/health/live")).status).toBe(200);
      expect((await request(app).get("/api/v1/health/ready")).status).toBe(200);

      const assets = await request(app).get("/api/v1/assets");
      expect(assets.status).toBe(200);
      expect(assets.body.data.stablecoins.length).toBeGreaterThanOrEqual(7);

      const corridors = await request(app).get("/api/v1/corridors");
      expect(corridors.status).toBe(200);
      expect(corridors.body.data.length).toBeGreaterThanOrEqual(10);

      repo.upsertAnchorMetadata({
        anchorId: "ngnc-africa",
        transferServerUrl: null,
        sep24ServerUrl: "https://anchor.ngnc.online/sep24",
        sep38QuoteServerUrl: null,
        webAuthEndpoint: "https://anchor.ngnc.online/auth",
        depositAssets: [],
        withdrawAssets: [
          {
            code: "NGNC",
            enabled: true,
            feeFixed: 0,
            feePercent: 0.25,
            minAmount: 10000,
            maxAmount: 5000000,
          },
        ],
      });

      const routes = await request(app).get(
        "/api/v1/routes?from=USD&to=NGN&amount=200&sourceChain=stellar&sort=best_value",
      );
      expect(routes.status).toBe(200);
      expect(routes.body.meta.count).toBeGreaterThanOrEqual(1);
      expect(typeof routes.body.data[0].spreadBps).toBe("number");
      const ngncRoute = (
        routes.body.data as Array<{
          offRampAnchorId: string;
          handoff: { sep24Endpoint: string | null };
        }>
      ).find((r) => r.offRampAnchorId === "ngnc-africa");
      expect(ngncRoute?.handoff.sep24Endpoint).toBe("https://anchor.ngnc.online/sep24");

      repo.recordProbe({
        anchorId: "ngnc-africa",
        reachable: true,
        latencyMs: 120,
        hasSep24: true,
        hasSep38: true,
        error: null,
      });

      const anchor = await request(app).get("/api/v1/anchors/ngnc-africa");
      expect(anchor.status).toBe(200);
      expect(anchor.body.data.reliability.sampleCount).toBe(1);
      expect(anchor.body.data.reliability.uptimePct).toBe(100);

      const metrics = await request(app).get("/metrics");
      expect(metrics.status).toBe(200);
      expect(metrics.text).toContain("corridor_radar_route_queries_total");
    } finally {
      repo.close();
    }
  });

  it("supports target-rate alert CRUD with secret redaction and optional API key", async () => {
    const { app, repo } = buildTestServer("radar-secret");
    try {
      const payload = {
        fromCurrency: "USD",
        toCurrency: "NGN",
        targetRate: 1600,
        webhookUrl: "https://example.com/hook",
        secret: "whsec_123",
      };
      expect((await request(app).post("/api/v1/alerts").send(payload)).status).toBe(401);

      const created = await request(app)
        .post("/api/v1/alerts")
        .set("x-api-key", "radar-secret")
        .send(payload);
      expect(created.status).toBe(201);
      expect(created.body.data.secret).toBe("[REDACTED]");
      const alertId = created.body.data.id as string;

      const list = await request(app).get("/api/v1/alerts");
      expect(list.status).toBe(200);
      expect(list.body.data).toHaveLength(1);

      expect(
        (await request(app).delete(`/api/v1/alerts/${alertId}`).set("x-api-key", "radar-secret"))
          .status,
      ).toBe(204);
    } finally {
      repo.close();
    }
  });

  it("runs PostgreSQL schema migrations", async () => {
    const query = jest.fn(async (text: string) =>
      text.includes("SELECT 1") ? { rows: [{ ok: 1 }], rowCount: 1 } : { rows: [], rowCount: 0 },
    );
    const end = jest.fn(async () => undefined);
    const pg = new PostgresRepository({ query: query as PgPoolLike["query"], end });
    await pg.migrate();
    expect(query).toHaveBeenCalledWith(POSTGRES_MIGRATION_SQL);
    expect(await pg.ping()).toBe(true);
    await pg.close();
  });

  it("blocks localhost and private IPs via SSRF guard and sets X-Request-Id", async () => {
    await expect(assertSafeWebhookUrl("http://localhost:8080/hook")).rejects.toThrow("localhost");
    await expect(assertSafeWebhookUrl("http://169.254.169.254/latest")).rejects.toThrow(
      "private IP",
    );

    const { app, repo } = buildTestServer();
    try {
      const live = await request(app).get("/api/v1/health/live");
      expect(live.headers["x-request-id"]).toBeTruthy();

      const blocked = await request(app).post("/api/v1/alerts").send({
        fromCurrency: "USD",
        toCurrency: "NGN",
        targetRate: 1600,
        webhookUrl: "http://127.0.0.1:9999/hook",
      });
      expect(blocked.status).toBe(400);

      repo.recordQuoteSnapshot({
        corridorId: "USD-NGN",
        anchorId: "ngnc-africa",
        effectiveRate: 1560,
        midMarketRate: 1580,
        spreadBps: 127,
        oracleProvider: "reflector",
        dataSource: "live",
      });
      const hist = await request(app).get("/api/v1/history?corridor=USD-NGN&days=30");
      expect(hist.status).toBe(200);
      expect(hist.body.data).toHaveLength(1);
      expect(hist.body.data[0].spreadBps).toBe(127);

      const anchorHist = await request(app).get("/api/v1/anchors/ngnc-africa/history?days=30");
      expect(anchorHist.status).toBe(200);
      expect(anchorHist.body.data.quotes).toHaveLength(1);
    } finally {
      repo.close();
    }
  });
});
