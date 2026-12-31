import type { LiveAnchorAssetInfo, LiveAnchorMetadata } from "@corridor-radar/core";

export interface PgQueryResult<R = Record<string, unknown>> {
  rows: R[];
  rowCount: number | null;
}

export interface PgPoolLike {
  query<R = Record<string, unknown>>(text: string, values?: unknown[]): Promise<PgQueryResult<R>>;
  end(): Promise<void>;
}

export const POSTGRES_MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS anchor_probes (
  id TEXT PRIMARY KEY,
  anchor_id TEXT NOT NULL,
  reachable BOOLEAN NOT NULL,
  latency_ms INTEGER NOT NULL,
  has_sep24 BOOLEAN NOT NULL,
  has_sep38 BOOLEAN NOT NULL,
  error TEXT,
  checked_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_alerts (
  id TEXT PRIMARY KEY,
  from_currency TEXT NOT NULL,
  to_currency TEXT NOT NULL,
  target_rate DOUBLE PRECISION NOT NULL,
  webhook_url TEXT NOT NULL,
  secret TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  last_triggered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS anchor_metadata (
  anchor_id TEXT PRIMARY KEY,
  transfer_server_url TEXT,
  sep24_server_url TEXT,
  sep38_quote_server_url TEXT,
  web_auth_endpoint TEXT,
  deposit_assets_json TEXT NOT NULL,
  withdraw_assets_json TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
`;

/**
 * Async PostgreSQL adapter for multi-replica production deployments.
 */
export class PostgresRepository {
  constructor(private readonly pool: PgPoolLike) {}

  async migrate(): Promise<void> {
    await this.pool.query(POSTGRES_MIGRATION_SQL);
  }

  async ping(): Promise<boolean> {
    const res = await this.pool.query<{ ok: number }>("SELECT 1 AS ok");
    return Number(res.rows[0]?.ok) === 1;
  }

  async upsertAnchorMetadata(
    meta: Omit<LiveAnchorMetadata, "updatedAt">,
  ): Promise<LiveAnchorMetadata> {
    const updatedAt = new Date().toISOString();
    await this.pool.query(
      `INSERT INTO anchor_metadata (
        anchor_id, transfer_server_url, sep24_server_url, sep38_quote_server_url,
        web_auth_endpoint, deposit_assets_json, withdraw_assets_json, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      ON CONFLICT(anchor_id) DO UPDATE SET
        transfer_server_url = EXCLUDED.transfer_server_url,
        sep24_server_url = EXCLUDED.sep24_server_url,
        sep38_quote_server_url = EXCLUDED.sep38_quote_server_url,
        web_auth_endpoint = EXCLUDED.web_auth_endpoint,
        deposit_assets_json = EXCLUDED.deposit_assets_json,
        withdraw_assets_json = EXCLUDED.withdraw_assets_json,
        updated_at = EXCLUDED.updated_at`,
      [
        meta.anchorId,
        meta.transferServerUrl,
        meta.sep24ServerUrl,
        meta.sep38QuoteServerUrl,
        meta.webAuthEndpoint,
        JSON.stringify(meta.depositAssets),
        JSON.stringify(meta.withdrawAssets),
        updatedAt,
      ],
    );
    return { ...meta, updatedAt };
  }

  async listAnchorMetadata(): Promise<LiveAnchorMetadata[]> {
    const res = await this.pool.query<{
      anchor_id: string;
      transfer_server_url: string | null;
      sep24_server_url: string | null;
      sep38_quote_server_url: string | null;
      web_auth_endpoint: string | null;
      deposit_assets_json: string;
      withdraw_assets_json: string;
      updated_at: string;
    }>("SELECT * FROM anchor_metadata ORDER BY anchor_id ASC");
    return res.rows.map((row) => ({
      anchorId: row.anchor_id,
      transferServerUrl: row.transfer_server_url,
      sep24ServerUrl: row.sep24_server_url,
      sep38QuoteServerUrl: row.sep38_quote_server_url,
      webAuthEndpoint: row.web_auth_endpoint,
      depositAssets: JSON.parse(row.deposit_assets_json) as LiveAnchorAssetInfo[],
      withdrawAssets: JSON.parse(row.withdraw_assets_json) as LiveAnchorAssetInfo[],
      updatedAt: row.updated_at,
    }));
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
