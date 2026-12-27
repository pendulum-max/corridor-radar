import type { DataSource, OracleProvider } from "../types";

export interface OraclePriceQuote {
  pair: string;
  rate: number;
  provider: OracleProvider;
  source: DataSource;
  fetchedAt: string;
}

/**
 * Pluggable price oracle interface for mid-market FX reference rates.
 * Implementations can target Reflector, Pyth, RedStone, or Chainlink.
 */
export interface OracleAdapter {
  readonly provider: OracleProvider;
  getMidMarketRate(base: string, quote: string): Promise<OraclePriceQuote>;
}

/**
 * Compute FX spread in basis points (1% = 100 bps).
 * Positive values indicate the user receives less than mid-market.
 */
export function computeSpreadBps(effectiveRate: number, midMarketRate: number): number {
  if (midMarketRate <= 0) return 0;
  return Math.round(((midMarketRate - effectiveRate) / midMarketRate) * 10_000);
}
