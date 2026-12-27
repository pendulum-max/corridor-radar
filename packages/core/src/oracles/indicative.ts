import type { OracleAdapter, OraclePriceQuote } from "./types";

/**
 * Reference mid-market FX table used as fallback when no live oracle feed
 * (Reflector / Pyth / RedStone / Chainlink) is configured.
 */
const INDICATIVE_USD_RATES: Record<string, number> = {
  USD: 1,
  USDC: 1,
  PYUSD: 1,
  USDT0: 1,
  USDe: 1,
  MGUSD: 1,
  YLDS: 1,
  EUR: 0.92,
  EURC: 0.92,
  NGN: 1580,
  KES: 129,
  GHS: 15.2,
  BRL: 5.75,
  ARS: 1030,
  MXN: 20.1,
  PHP: 58.2,
  INR: 84.5,
};

export class IndicativeOracleAdapter implements OracleAdapter {
  readonly provider = "indicative" as const;

  async getMidMarketRate(base: string, quote: string): Promise<OraclePriceQuote> {
    const basePerUsd = INDICATIVE_USD_RATES[base.toUpperCase()] ?? INDICATIVE_USD_RATES[base];
    const quotePerUsd = INDICATIVE_USD_RATES[quote.toUpperCase()] ?? INDICATIVE_USD_RATES[quote];
    const rate = basePerUsd && quotePerUsd ? quotePerUsd / basePerUsd : 1;

    return {
      pair: `${base}/${quote}`,
      rate,
      provider: this.provider,
      source: "estimated",
      fetchedAt: new Date().toISOString(),
    };
  }
}
