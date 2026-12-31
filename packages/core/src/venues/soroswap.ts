import { resolveStellarAsset } from "./horizon";
import type { FxQuote, FxQuoteOptions, FxVenueAdapter } from "./types";

export interface SoroswapAdapterOptions {
  apiKey?: string;
  baseUrl?: string;
  timeoutMs?: number;
}

interface SoroswapQuoteResponse {
  amountOut?: string | number;
}

function toSoroswapAssetId(
  code: string,
  override?: FxQuoteOptions["sourceAssetOverride"],
): string | null {
  const resolved = resolveStellarAsset(code, override);
  if (!resolved) return null;
  if (resolved.type === "native") return "native";
  return `${resolved.code}:${resolved.issuer}`;
}

/**
 * Live Soroswap Aggregator adapter (routes across Soroswap AMM, Aquarius, Comet, and SDEX).
 * Returns `null` when `apiKey` is not configured or an asset lacks a Stellar issuer.
 */
export class SoroswapFxVenueAdapter implements FxVenueAdapter {
  readonly venue = "soroswap" as const;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(options: SoroswapAdapterOptions = {}) {
    this.apiKey = options.apiKey ?? "";
    this.baseUrl = (options.baseUrl ?? "https://api.soroswap.finance").replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 4_000;
  }

  async getQuote(
    sourceAsset: string,
    destAsset: string,
    amount: number,
    options?: FxQuoteOptions,
  ): Promise<FxQuote | null> {
    if (!this.apiKey) return null;

    const assetIn = toSoroswapAssetId(sourceAsset, options?.sourceAssetOverride);
    const assetOut = toSoroswapAssetId(destAsset, options?.destAssetOverride);
    if (!assetIn || !assetOut || assetIn === assetOut) return null;

    const stroops = Math.round(amount * 1e7);
    if (!Number.isFinite(stroops) || stroops <= 0) return null;

    try {
      const res = await fetch(`${this.baseUrl}/quote?network=mainnet`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          assetIn,
          assetOut,
          amount: String(stroops),
          kind: "exactIn",
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) return null;

      const body = (await res.json()) as SoroswapQuoteResponse;
      const outStroops = Number(body.amountOut);
      if (!Number.isFinite(outStroops) || outStroops <= 0) return null;

      const outputAmount = outStroops / 1e7;
      return {
        venue: this.venue,
        sourceAsset,
        destAsset,
        inputAmount: amount,
        outputAmount,
        rate: outputAmount / amount,
        source: "live",
      };
    } catch {
      return null;
    }
  }
}
