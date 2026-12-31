import crypto from "node:crypto";
import {
  aggregateRoutes,
  CORRIDORS,
  fetchSepInfo,
  probeAnchorSep1,
  SEED_ANCHORS,
  type AnchorProfile,
  type FxVenueAdapter,
  type LiveAnchorMetadata,
  type OracleAdapter,
} from "@corridor-radar/core";
import type { CorridorRepository } from "../db/types";
import { assertSafeWebhookUrl } from "../security/ssrf";
import { logger } from "../utils/logger";

export interface ProbeSummary {
  anchorsProbed: number;
  reachable: number;
  alertsTriggered: number;
  ranAt: string;
}

export class AnchorProber {
  private timer: NodeJS.Timeout | null = null;
  private inFlight = false;

  constructor(
    private readonly repo: CorridorRepository,
    private readonly options: {
      intervalMs: number;
      anchors?: readonly AnchorProfile[];
      oracle?: OracleAdapter;
      fxVenue?: FxVenueAdapter;
      allowPrivateWebhooks?: boolean;
    },
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.runOnce().catch((err) => {
        logger.error({ err }, "Scheduled anchor probe failed");
      });
    }, this.options.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runOnce(): Promise<ProbeSummary> {
    if (this.inFlight) {
      return {
        anchorsProbed: 0,
        reachable: 0,
        alertsTriggered: 0,
        ranAt: new Date().toISOString(),
      };
    }
    this.inFlight = true;
    let reachable = 0;
    let alertsTriggered = 0;

    try {
      const anchors = this.options.anchors ?? SEED_ANCHORS;
      for (const anchor of anchors) {
        const res = await probeAnchorSep1(anchor.domain);
        if (res.reachable) {
          reachable += 1;
          const infoUrl = res.sep24ServerUrl ?? res.transferServerUrl;
          const info = infoUrl ? await fetchSepInfo(infoUrl).catch(() => null) : null;
          this.repo.upsertAnchorMetadata({
            anchorId: anchor.id,
            transferServerUrl: res.transferServerUrl,
            sep24ServerUrl: res.sep24ServerUrl,
            sep38QuoteServerUrl: res.sep38QuoteServerUrl,
            webAuthEndpoint: res.webAuthEndpoint,
            depositAssets: info?.reachable ? info.deposit : [],
            withdrawAssets: info?.reachable ? info.withdraw : [],
          });
        }
        this.repo.recordProbe({
          anchorId: anchor.id,
          reachable: res.reachable,
          latencyMs: res.latencyMs,
          hasSep24: res.hasSep24Server,
          hasSep38: res.hasSep38QuoteServer,
          error: res.error,
        });
      }

      const liveMetadataByAnchor = new Map<string, LiveAnchorMetadata>(
        this.repo.listAnchorMetadata().map((m) => [m.anchorId, m]),
      );

      // Record quote history snapshots for trend/spread charts
      for (const corridor of CORRIDORS.slice(0, 6)) {
        const routes = await aggregateRoutes(
          { from: corridor.from, to: corridor.to, amount: 200, sort: "best_value" },
          {
            anchors,
            oracle: this.options.oracle,
            fxVenue: this.options.fxVenue,
            liveMetadataByAnchor,
          },
        );
        for (const r of routes) {
          this.repo.recordQuoteSnapshot({
            corridorId: corridor.id,
            anchorId: r.offRampAnchorId,
            effectiveRate: r.effectiveRate,
            midMarketRate: r.midMarketRate,
            spreadBps: r.spreadBps,
            oracleProvider: r.oracleProvider,
            dataSource: r.dataSource,
          });
        }
      }

      const activeAlerts = this.repo.listAlerts(true);
      for (const alert of activeAlerts) {
        const routes = await aggregateRoutes(
          { from: alert.fromCurrency, to: alert.toCurrency, amount: 200, sort: "best_value" },
          {
            anchors,
            oracle: this.options.oracle,
            fxVenue: this.options.fxVenue,
            liveMetadataByAnchor,
          },
        );
        const best = routes[0];
        if (!best || best.effectiveRate < alert.targetRate) continue;

        try {
          await assertSafeWebhookUrl(alert.webhookUrl, this.options.allowPrivateWebhooks ?? false);
          const body = JSON.stringify({
            alertId: alert.id,
            corridor: `${alert.fromCurrency}-${alert.toCurrency}`,
            targetRate: alert.targetRate,
            effectiveRate: best.effectiveRate,
            anchor: best.offRampAnchorName,
            spreadBps: best.spreadBps,
            triggeredAt: new Date().toISOString(),
          });
          const headers: Record<string, string> = { "Content-Type": "application/json" };
          if (alert.secret) {
            const ts = Math.floor(Date.now() / 1000).toString();
            headers["X-Corridor-Timestamp"] = ts;
            headers["X-Corridor-Signature"] =
              `sha256=${crypto.createHmac("sha256", alert.secret).update(`${ts}.${body}`).digest("hex")}`;
          }
          const resp = await fetch(alert.webhookUrl, {
            method: "POST",
            headers,
            body,
            signal: AbortSignal.timeout(5_000),
          });
          if (resp.ok) {
            this.repo.markAlertTriggered(alert.id);
            alertsTriggered += 1;
          }
        } catch (err) {
          logger.warn({ err, alertId: alert.id }, "Failed to dispatch target-rate alert");
        }
      }

      return {
        anchorsProbed: (this.options.anchors ?? SEED_ANCHORS).length,
        reachable,
        alertsTriggered,
        ranAt: new Date().toISOString(),
      };
    } finally {
      this.inFlight = false;
    }
  }
}
