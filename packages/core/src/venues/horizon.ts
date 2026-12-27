import { STABLECOIN_ASSETS } from "../registry";
import type { FxQuote, FxVenueAdapter } from "./types";

interface HorizonPathRecord {
  destination_amount: string;
}

interface HorizonPathsResponse {
  _embedded?: {
    records?: HorizonPathRecord[];
  };
}

function findAssetParams(code: string): { type: string; code: string; issuer?: string } | null {
  if (code === "XLM") return { type: "native", code: "XLM" };
  const asset = STABLECOIN_ASSETS.find((a) => a.code.toUpperCase() === code.toUpperCase());
  if (!asset || !asset.issuer) return null;
  return { type: "credit_alphanum4", code: asset.code, issuer: asset.issuer };
}

/**
 * Live Stellar Horizon `/paths/strict-send` venue adapter.
 * Returns `null` when an asset lacks a configured issuer or Horizon is unreachable.
 */
export class HorizonFxVenueAdapter implements FxVenueAdapter {
  readonly venue = "horizon" as const;

  constructor(
    private readonly horizonUrl = "https://horizon.stellar.org",
    private readonly timeoutMs = 4_000,
  ) {}

  async getQuote(sourceAsset: string, destAsset: string, amount: number): Promise<FxQuote | null> {
    if (sourceAsset.toUpperCase() === destAsset.toUpperCase()) {
      return {
        venue: this.venue,
        sourceAsset,
        destAsset,
        inputAmount: amount,
        outputAmount: amount,
        rate: 1,
        source: "live",
      };
    }

    const src = findAssetParams(sourceAsset);
    const dst = findAssetParams(destAsset);
    if (!src || !dst) return null;

    const url = new URL("/paths/strict-send", this.horizonUrl);
    url.searchParams.set("source_asset_type", src.type);
    if (src.type !== "native" && src.issuer) {
      url.searchParams.set("source_asset_code", src.code);
      url.searchParams.set("source_asset_issuer", src.issuer);
    }
    url.searchParams.set("source_amount", amount.toFixed(7));
    url.searchParams.set(
      "destination_assets",
      dst.type === "native" ? "native" : `${dst.code}:${dst.issuer}`,
    );

    try {
      const res = await fetch(url.toString(), {
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) return null;
      const body = (await res.json()) as HorizonPathsResponse;
      const best = body._embedded?.records?.[0];
      if (!best) return null;
      const outputAmount = Number(best.destination_amount);
      if (!Number.isFinite(outputAmount) || outputAmount <= 0) return null;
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
