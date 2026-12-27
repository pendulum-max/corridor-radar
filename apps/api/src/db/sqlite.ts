import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ReliabilityMetrics } from "@corridor-radar/core";
import Database from "better-sqlite3";
import type {
  AnchorProbeRecord,
  CorridorRepository,
  CreateRateAlertInput,
  QuoteHistoryRecord,
  RateAlert,
} from "./types";

interface ProbeRow {
  id: string;
  anchor_id: string;
  reachable: number;
  latency_ms: number;
  has_sep24: number;
  has_sep38: number;
  error: string | null;
  checked_at: string;
}

interface AlertRow {
  id: string;
  from_currency: string;
  to_currency: string;
  target_rate: number;
  webhook_url: string;
  secret: string | null;
  active: number;
  last_triggered_at: string | null;
  created_at: string;
}

function mapProbe(row: ProbeRow): AnchorProbeRecord {
  return {
    id: row.id,
    anchorId: row.anchor_id,
    reachable: row.reachable === 1,
    latencyMs: row.latency_ms,
    hasSep24: row.has_sep24 === 1,
    hasSep38: row.has_sep38 === 1,
    error: row.error,
    checkedAt: row.checked_at,
  };
}

interface QuoteHistoryRow {
  id: string;
  corridor_id: string;
  anchor_id: string;
  effective_rate: number;
  mid_market_rate: number;
  spread_bps: number;
  oracle_provider: string;
  data_source: string;
  recorded_at: string;
}

function mapQuoteHistory(row: QuoteHistoryRow): QuoteHistoryRecord {
  return {
    id: row.id,
    corridorId: row.corridor_id,
    anchorId: row.anchor_id,
    effectiveRate: row.effective_rate,
    midMarketRate: row.mid_market_rate,
    spreadBps: row.spread_bps,
    oracleProvider: row.oracle_provider,
    dataSource: row.data_source,
    recordedAt: row.recorded_at,
  };
}

function mapAlert(row: AlertRow): RateAlert {
  return {
    id: row.id,
    fromCurrency: row.from_currency,
    toCurrency: row.to_currency,
    targetRate: row.target_rate,
    webhookUrl: row.webhook_url,
    secret: row.secret,
    active: row.active === 1,
    lastTriggeredAt: row.last_triggered_at,
    createdAt: row.created_at,
  };
}

export class SqliteRepository implements CorridorRepository {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath);
    this.db.pragma("journal_mode = WAL");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS anchor_probes (
        id TEXT PRIMARY KEY,
        anchor_id TEXT NOT NULL,
        reachable INTEGER NOT NULL,
        latency_ms INTEGER NOT NULL,
        has_sep24 INTEGER NOT NULL,
        has_sep38 INTEGER NOT NULL,
        error TEXT,
        checked_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_probes_anchor_checked ON anchor_probes(anchor_id, checked_at DESC);

      CREATE TABLE IF NOT EXISTS rate_alerts (
        id TEXT PRIMARY KEY,
        from_currency TEXT NOT NULL,
        to_currency TEXT NOT NULL,
        target_rate REAL NOT NULL,
        webhook_url TEXT NOT NULL,
        secret TEXT,
        active INTEGER NOT NULL DEFAULT 1,
        last_triggered_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS quote_history (
        id TEXT PRIMARY KEY,
        corridor_id TEXT NOT NULL,
        anchor_id TEXT NOT NULL,
        effective_rate REAL NOT NULL,
        mid_market_rate REAL NOT NULL,
        spread_bps INTEGER NOT NULL,
        oracle_provider TEXT NOT NULL,
        data_source TEXT NOT NULL,
        recorded_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_quote_history_corridor_time ON quote_history(corridor_id, recorded_at DESC);
      CREATE INDEX IF NOT EXISTS idx_quote_history_anchor_time ON quote_history(anchor_id, recorded_at DESC);
    `);
  }

  recordProbe(input: Omit<AnchorProbeRecord, "id" | "checkedAt">): AnchorProbeRecord {
    const id = crypto.randomUUID();
    const checkedAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO anchor_probes (
          id, anchor_id, reachable, latency_ms, has_sep24, has_sep38, error, checked_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.anchorId,
        input.reachable ? 1 : 0,
        input.latencyMs,
        input.hasSep24 ? 1 : 0,
        input.hasSep38 ? 1 : 0,
        input.error,
        checkedAt,
      );
    return { id, checkedAt, ...input };
  }

  listProbes(anchorId: string, limit = 25): AnchorProbeRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM anchor_probes WHERE anchor_id = ? ORDER BY checked_at DESC LIMIT ?")
      .all(anchorId, limit) as ProbeRow[];
    return rows.map(mapProbe);
  }

  getReliabilityMetrics(anchorId: string, fallbackScore: number): ReliabilityMetrics {
    const probes = this.listProbes(anchorId, 50);
    if (probes.length === 0) {
      return {
        score: fallbackScore,
        uptimePct: fallbackScore,
        medianLatencyMs: null,
        sampleCount: 0,
      };
    }

    const ok = probes.filter((p) => p.reachable);
    const uptimePct = Number(((ok.length / probes.length) * 100).toFixed(1));
    const sortedLat = ok.map((p) => p.latencyMs).sort((a, b) => a - b);
    const medianLatencyMs =
      sortedLat.length > 0 ? (sortedLat[Math.floor(sortedLat.length / 2)] ?? null) : null;
    const latencyBonus =
      medianLatencyMs === null ? 0 : Math.max(0, 100 - Math.min(100, medianLatencyMs / 25));
    const score = Math.round(0.8 * uptimePct + 0.2 * latencyBonus);

    return { score, uptimePct, medianLatencyMs, sampleCount: probes.length };
  }

  recordQuoteSnapshot(input: Omit<QuoteHistoryRecord, "id" | "recordedAt">): QuoteHistoryRecord {
    const id = crypto.randomUUID();
    const recordedAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO quote_history (
          id, corridor_id, anchor_id, effective_rate, mid_market_rate, spread_bps, oracle_provider, data_source, recorded_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.corridorId,
        input.anchorId,
        input.effectiveRate,
        input.midMarketRate,
        input.spreadBps,
        input.oracleProvider,
        input.dataSource,
        recordedAt,
      );
    return { id, recordedAt, ...input };
  }

  listQuoteHistory(options: {
    corridorId?: string;
    anchorId?: string;
    days?: number;
    limit?: number;
  }): QuoteHistoryRecord[] {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (options.corridorId) {
      clauses.push("corridor_id = ?");
      params.push(options.corridorId.toUpperCase());
    }
    if (options.anchorId) {
      clauses.push("anchor_id = ?");
      params.push(options.anchorId);
    }
    if (options.days && options.days > 0) {
      const cutoff = new Date(Date.now() - options.days * 86_400_000).toISOString();
      clauses.push("recorded_at >= ?");
      params.push(cutoff);
    }

    const limit = Math.min(500, Math.max(1, options.limit ?? 120));
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(`SELECT * FROM quote_history ${where} ORDER BY recorded_at DESC LIMIT ?`)
      .all(...params, limit) as QuoteHistoryRow[];
    return rows.map(mapQuoteHistory);
  }

  createAlert(input: CreateRateAlertInput): RateAlert {
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO rate_alerts (
          id, from_currency, to_currency, target_rate, webhook_url, secret, active, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
      )
      .run(
        id,
        input.fromCurrency.toUpperCase(),
        input.toCurrency.toUpperCase(),
        input.targetRate,
        input.webhookUrl,
        input.secret ?? null,
        createdAt,
      );
    const created = this.getAlert(id);
    if (!created) throw new Error("Failed to read back created alert");
    return created;
  }

  getAlert(id: string): RateAlert | null {
    const row = this.db.prepare("SELECT * FROM rate_alerts WHERE id = ?").get(id) as
      AlertRow | undefined;
    return row ? mapAlert(row) : null;
  }

  listAlerts(activeOnly = false): RateAlert[] {
    const sql = activeOnly
      ? "SELECT * FROM rate_alerts WHERE active = 1 ORDER BY created_at DESC"
      : "SELECT * FROM rate_alerts ORDER BY created_at DESC";
    return (this.db.prepare(sql).all() as AlertRow[]).map(mapAlert);
  }

  markAlertTriggered(id: string): void {
    this.db
      .prepare("UPDATE rate_alerts SET last_triggered_at = ? WHERE id = ?")
      .run(new Date().toISOString(), id);
  }

  deleteAlert(id: string): boolean {
    return this.db.prepare("DELETE FROM rate_alerts WHERE id = ?").run(id).changes > 0;
  }

  ping(): boolean {
    const row = this.db.prepare("SELECT 1 AS ok").get() as { ok: number } | undefined;
    return row?.ok === 1;
  }

  close(): void {
    this.db.close();
  }
}
