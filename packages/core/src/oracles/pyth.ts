import { IndicativeOracleAdapter } from "./indicative";
import type { OracleAdapter, OraclePriceQuote } from "./types";

/**
 * Public Pyth Hermes price feed IDs for major FX / stablecoin pairs vs USD.
 */
const PYTH_USD_FEED_IDS: Record<string, string> = {
  EUR: "a995d00bb36a63cef7fd2c287dc105fc8f3d93779f062f09551b0af3e81ec30b",
  BRL: "d2db4dbf1aea74e0f666b0e8f73b9580d407f5e5cf931940b06dc633d7a95906",
  MXN: "e13b1c1ffb32f34e1be9545583f01ef385fde7f42ee66049d30570dc866b77ca",
  INR: "0ac0f9a2886fc2dd708bc66cc2cea359052ce89d324f45d95fadbc6c4fcf1809",
  PHP: "4e3037c822d852d79af3ac80e35eb420ee3b870dca49f9344a38ef4773fb0585",
};

interface PythHermesResponse {
  parsed?: Array<{
    id: string;
    price: {
      price: string;
      expo: number;
    };
  }>;
}

/**
 * Live Pyth Hermes HTTP oracle adapter with graceful fallback to IndicativeOracleAdapter.
 */
export class PythOracleAdapter implements OracleAdapter {
  readonly provider = "pyth" as const;
  private readonly fallback = new IndicativeOracleAdapter();

  constructor(
    private readonly hermesUrl = "https://hermes.pyth.network",
    private readonly timeoutMs = 4_000,
  ) {}

  async getMidMarketRate(base: string, quote: string): Promise<OraclePriceQuote> {
    const baseKey = base.toUpperCase();
    const quoteKey = quote.toUpperCase();
    const normalizedBase = ["USDC", "PYUSD", "USDT0", "USDE", "MGUSD", "YLDS"].includes(baseKey)
      ? "USD"
      : baseKey;
    const normalizedQuote = ["USDC", "PYUSD", "USDT0", "USDE", "MGUSD", "YLDS"].includes(quoteKey)
      ? "USD"
      : quoteKey;

    if (normalizedBase === normalizedQuote) {
      return {
        pair: `${base}/${quote}`,
        rate: 1,
        provider: this.provider,
        source: "live",
        fetchedAt: new Date().toISOString(),
      };
    }

    const baseFeed = normalizedBase === "USD" ? null : PYTH_USD_FEED_IDS[normalizedBase];
    const quoteFeed = normalizedQuote === "USD" ? null : PYTH_USD_FEED_IDS[normalizedQuote];

    const feedIds = [baseFeed, quoteFeed].filter((id): id is string => Boolean(id));
    if (
      feedIds.length === 0 ||
      (normalizedBase !== "USD" && !baseFeed) ||
      (normalizedQuote !== "USD" && !quoteFeed)
    ) {
      return this.fallback.getMidMarketRate(base, quote);
    }

    try {
      const url = new URL("/v2/updates/price/latest", this.hermesUrl);
      for (const id of feedIds) {
        url.searchParams.append("ids[]", `0x${id}`);
      }
      const res = await fetch(url.toString(), { signal: AbortSignal.timeout(this.timeoutMs) });
      if (!res.ok) return this.fallback.getMidMarketRate(base, quote);

      const body = (await res.json()) as PythHermesResponse;
      const prices = new Map<string, number>();
      for (const item of body.parsed ?? []) {
        const numeric = Number(item.price.price) * 10 ** item.price.expo;
        if (Number.isFinite(numeric) && numeric > 0) {
          prices.set(item.id.replace(/^0x/, ""), numeric);
        }
      }

      const baseUsd = normalizedBase === "USD" ? 1 : prices.get(baseFeed!);
      const quoteUsd = normalizedQuote === "USD" ? 1 : prices.get(quoteFeed!);
      if (!baseUsd || !quoteUsd) {
        return this.fallback.getMidMarketRate(base, quote);
      }

      return {
        pair: `${base}/${quote}`,
        rate: quoteUsd / baseUsd,
        provider: this.provider,
        source: "live",
        fetchedAt: new Date().toISOString(),
      };
    } catch {
      return this.fallback.getMidMarketRate(base, quote);
    }
  }
}
