import { IndicativeOracleAdapter } from "./indicative";
import type { OracleAdapter, OraclePriceQuote } from "./types";

/**
 * Public Pyth Hermes price feed IDs for major FX pairs vs USD.
 * `unitsPerUsd: true` means the feed reports quote units per 1 USD (e.g. FX.USD/BRL).
 * `unitsPerUsd: false` means the feed reports USD per 1 base unit (e.g. FX.EUR/USD).
 */
const PYTH_FX_FEEDS: Record<string, { id: string; unitsPerUsd: boolean }> = {
  EUR: {
    id: "a995d00bb36a63cef7fd2c287dc105fc8f3d93779f062f09551b0af3e81ec30b",
    unitsPerUsd: false,
  },
  BRL: {
    id: "d2db4dbf1aea74e0f666b0e8f73b9580d407f5e5cf931940b06dc633d7a95906",
    unitsPerUsd: true,
  },
  MXN: {
    id: "e13b1c1ffb32f34e1be9545583f01ef385fde7f42ee66049d30570dc866b77ca",
    unitsPerUsd: true,
  },
  INR: {
    id: "0ac0f9a2886fc2dd708bc66cc2cea359052ce89d324f45d95fadbc6c4fcf1809",
    unitsPerUsd: true,
  },
  PHP: {
    id: "4e3037c822d852d79af3ac80e35eb420ee3b870dca49f9344a38ef4773fb0585",
    unitsPerUsd: true,
  },
};

const USD_STABLECOINS = new Set(["USDC", "PYUSD", "USDT0", "USDE", "MGUSD", "YLDS", "YUSDC"]);
const EUR_STABLECOINS = new Set(["EURC"]);

interface PythHermesResponse {
  parsed?: Array<{
    id: string;
    price: {
      price: string;
      expo: number;
    };
  }>;
}

export interface PythOracleOptions {
  throwOnMiss?: boolean;
  apiKey?: string;
}

function normalizeCurrency(code: string): string {
  const upper = code.toUpperCase();
  if (USD_STABLECOINS.has(upper)) return "USD";
  if (EUR_STABLECOINS.has(upper)) return "EUR";
  return upper;
}

/**
 * Live Pyth Hermes HTTP oracle adapter with optional fallback to IndicativeOracleAdapter.
 */
export class PythOracleAdapter implements OracleAdapter {
  readonly provider = "pyth" as const;
  private readonly fallback = new IndicativeOracleAdapter();

  constructor(
    private readonly hermesUrl = "https://hermes.pyth.network",
    private readonly timeoutMs = 4_000,
    private readonly options: PythOracleOptions = {},
  ) {}

  private handleMiss(base: string, quote: string, reason: string): Promise<OraclePriceQuote> {
    if (this.options.throwOnMiss) {
      return Promise.reject(new Error(reason));
    }
    return this.fallback.getMidMarketRate(base, quote);
  }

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

    const baseFeed = normalizedBase === "USD" ? null : PYTH_FX_FEEDS[normalizedBase];
    const quoteFeed = normalizedQuote === "USD" ? null : PYTH_FX_FEEDS[normalizedQuote];

    const feedIds = [baseFeed?.id, quoteFeed?.id].filter((id): id is string => Boolean(id));
    if (
      feedIds.length === 0 ||
      (normalizedBase !== "USD" && !baseFeed) ||
      (normalizedQuote !== "USD" && !quoteFeed)
    ) {
      return this.handleMiss(base, quote, `Pyth does not support ${base}/${quote}`);
    }

    try {
      const url = new URL("/v2/updates/price/latest", this.hermesUrl);
      for (const id of feedIds) {
        url.searchParams.append("ids[]", `0x${id}`);
      }
      const headers: Record<string, string> = {};
      if (this.options.apiKey) {
        headers.Authorization = `Bearer ${this.options.apiKey}`;
      }
      const res = await fetch(url.toString(), {
        headers,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) {
        return this.handleMiss(base, quote, `Pyth Hermes returned HTTP ${res.status}`);
      }

      const body = (await res.json()) as PythHermesResponse;
      const prices = new Map<string, number>();
      for (const item of body.parsed ?? []) {
        const numeric = Number(item.price.price) * 10 ** item.price.expo;
        if (Number.isFinite(numeric) && numeric > 0) {
          prices.set(item.id.replace(/^0x/, ""), numeric);
        }
      }

      const resolveUnitsPerUsd = (
        currency: string,
        feed: { id: string; unitsPerUsd: boolean } | null | undefined,
      ): number | null => {
        if (currency === "USD") return 1;
        if (!feed) return null;
        const raw = prices.get(feed.id);
        if (!raw || raw <= 0) return null;
        return feed.unitsPerUsd ? raw : 1 / raw;
      };

      const baseUnitsPerUsd = resolveUnitsPerUsd(normalizedBase, baseFeed);
      const quoteUnitsPerUsd = resolveUnitsPerUsd(normalizedQuote, quoteFeed);
      if (!baseUnitsPerUsd || !quoteUnitsPerUsd) {
        return this.handleMiss(base, quote, `Pyth missing parsed price for ${base}/${quote}`);
      }

      return {
        pair: `${base}/${quote}`,
        rate: quoteUnitsPerUsd / baseUnitsPerUsd,
        provider: this.provider,
        source: "live",
        fetchedAt: new Date().toISOString(),
      };
    } catch (err) {
      return this.handleMiss(
        base,
        quote,
        err instanceof Error ? err.message : `Pyth fetch failed for ${base}/${quote}`,
      );
    }
  }
}
