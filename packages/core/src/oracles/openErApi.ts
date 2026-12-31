import type { OracleAdapter, OraclePriceQuote } from "./types";

const USD_STABLECOINS = new Set(["USDC", "PYUSD", "USDT0", "USDE", "MGUSD", "YLDS", "YUSDC"]);
const EUR_STABLECOINS = new Set(["EURC"]);

function normalizeCurrency(code: string): string {
  const upper = code.toUpperCase();
  if (USD_STABLECOINS.has(upper)) return "USD";
  if (EUR_STABLECOINS.has(upper)) return "EUR";
  return upper;
}

interface OpenErApiResponse {
  result?: string;
  rates?: Record<string, number>;
}

/**
 * Live keyless FX oracle adapter backed by open.er-api.com (covers NGN, KES, GHS, ARS, BRL, MXN, PHP, INR, EUR, etc.).
 * Caches the USD base table in memory for `cacheTtlMs` (default 10 minutes).
 */
export class OpenErApiOracleAdapter implements OracleAdapter {
  readonly provider = "open_er_api" as const;
  private cachedRates: Record<string, number> | null = null;
  private cachedAtMs = 0;

  constructor(
    private readonly baseUrl = "https://open.er-api.com/v6/latest/USD",
    private readonly timeoutMs = 4_000,
    private readonly cacheTtlMs = 600_000,
  ) {}

  async getMidMarketRate(base: string, quote: string): Promise<OraclePriceQuote> {
    const normalizedBase = normalizeCurrency(base);
    const normalizedQuote = normalizeCurrency(quote);

    if (normalizedBase === normalizedQuote) {
      return {
        pair: `${base}/${quote}`,
        rate: 1,
        provider: this.provider,
        source: "live",
        fetchedAt: new Date().toISOString(),
      };
    }

    const now = Date.now();
    let source: "live" | "cached" = "cached";
    if (!this.cachedRates || now - this.cachedAtMs > this.cacheTtlMs) {
      const res = await fetch(this.baseUrl, {
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) {
        throw new Error(`OpenER API returned HTTP ${res.status}`);
      }
      const body = (await res.json()) as OpenErApiResponse;
      if (!body.rates || typeof body.rates !== "object") {
        throw new Error("Invalid OpenER API payload");
      }
      this.cachedRates = body.rates;
      this.cachedAtMs = now;
      source = "live";
    }

    const basePerUsd = normalizedBase === "USD" ? 1 : this.cachedRates[normalizedBase];
    const quotePerUsd = normalizedQuote === "USD" ? 1 : this.cachedRates[normalizedQuote];
    if (
      typeof basePerUsd !== "number" ||
      typeof quotePerUsd !== "number" ||
      basePerUsd <= 0 ||
      quotePerUsd <= 0
    ) {
      throw new Error(`OpenER API does not support ${base}/${quote}`);
    }

    return {
      pair: `${base}/${quote}`,
      rate: quotePerUsd / basePerUsd,
      provider: this.provider,
      source,
      fetchedAt: new Date(this.cachedAtMs).toISOString(),
    };
  }
}
