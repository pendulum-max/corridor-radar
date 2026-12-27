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

  async close(): Promise<void> {
    await this.pool.end();
  }
}
