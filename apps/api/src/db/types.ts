import type { LiveAnchorMetadata, ReliabilityMetrics } from "@corridor-radar/core";

export interface AnchorProbeRecord {
  id: string;
  anchorId: string;
  reachable: boolean;
  latencyMs: number;
  hasSep24: boolean;
  hasSep38: boolean;
  error: string | null;
  checkedAt: string;
}

export interface RateAlert {
  id: string;
  fromCurrency: string;
  toCurrency: string;
  targetRate: number;
  webhookUrl: string;
  secret: string | null;
  active: boolean;
  lastTriggeredAt: string | null;
  createdAt: string;
}

export interface CreateRateAlertInput {
  fromCurrency: string;
  toCurrency: string;
  targetRate: number;
  webhookUrl: string;
  secret?: string | null;
}

export interface QuoteHistoryRecord {
  id: string;
  corridorId: string;
  anchorId: string;
  effectiveRate: number;
  midMarketRate: number;
  spreadBps: number;
  oracleProvider: string;
  dataSource: string;
  recordedAt: string;
}

export interface CorridorRepository {
  recordProbe(input: Omit<AnchorProbeRecord, "id" | "checkedAt">): AnchorProbeRecord;
  listProbes(anchorId: string, limit?: number): AnchorProbeRecord[];
  getReliabilityMetrics(anchorId: string, fallbackScore: number): ReliabilityMetrics;

  upsertAnchorMetadata(meta: Omit<LiveAnchorMetadata, "updatedAt">): LiveAnchorMetadata;
  listAnchorMetadata(): LiveAnchorMetadata[];

  recordQuoteSnapshot(input: Omit<QuoteHistoryRecord, "id" | "recordedAt">): QuoteHistoryRecord;
  listQuoteHistory(options: {
    corridorId?: string;
    anchorId?: string;
    days?: number;
    limit?: number;
  }): QuoteHistoryRecord[];

  createAlert(input: CreateRateAlertInput): RateAlert;
  getAlert(id: string): RateAlert | null;
  listAlerts(activeOnly?: boolean): RateAlert[];
  markAlertTriggered(id: string): void;
  deleteAlert(id: string): boolean;

  ping(): boolean;
  close(): void;
}
