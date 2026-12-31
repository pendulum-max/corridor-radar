import { STABLECOIN_ASSETS, STELLAR_FIAT_ASSETS } from "../registry";
import type { StellarAssetRef } from "../types";
import type { FxQuote, FxQuoteOptions, FxVenueAdapter } from "./types";

interface HorizonPathRecord {
  destination_amount: string;
}

interface HorizonPathsResponse {
  _embedded?: {
    records?: HorizonPathRecord[];
  };
}

export interface ResolvedStellarAsset {
  type: "native" | "credit_alphanum4" | "credit_alphanum12";
  code: string;
  issuer?: string;
}

export function resolveStellarAsset(
  code: string,
  override?: StellarAssetRef,
): ResolvedStellarAsset | null {
  const upper = code.toUpperCase();
  if (upper === "XLM" && !override) {
    return { type: "native", code: "XLM" };
  }
  const ref =
    override ??
    (() => {
      const stable = STABLECOIN_ASSETS.find((a) => a.code.toUpperCase() === upper);
      if (stable?.issuer) return { code: stable.code, issuer: stable.issuer };
      return STELLAR_FIAT_ASSETS[upper] ?? null;
    })();

  if (!ref) return null;
  return {
    type: ref.code.length <= 4 ? "credit_alphanum4" : "credit_alphanum12",
    code: ref.code,
    issuer: ref.issuer,
  };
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

  async getQuote(
    sourceAsset: string,
    destAsset: string,
    amount: number,
    options?: FxQuoteOptions,
  ): Promise<FxQuote | null> {
    if (sourceAsset.toUpperCase() === destAsset.toUpperCase() && !options?.destAssetOverride) {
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

    const src = resolveStellarAsset(sourceAsset, options?.sourceAssetOverride);
    const dst = resolveStellarAsset(destAsset, options?.destAssetOverride);
    if (!src || !dst) return null;
    if (
      src.type !== "native" &&
      dst.type !== "native" &&
      src.code === dst.code &&
      src.issuer === dst.issuer
    ) {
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
