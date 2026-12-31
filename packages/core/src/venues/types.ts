import type { DataSource, FxVenue, StellarAssetRef } from "../types";

export interface FxQuote {
  venue: FxVenue;
  sourceAsset: string;
  destAsset: string;
  inputAmount: number;
  outputAmount: number;
  rate: number;
  source: DataSource;
}

export interface FxQuoteOptions {
  sourceAssetOverride?: StellarAssetRef;
  destAssetOverride?: StellarAssetRef;
}

/**
 * Pluggable FX liquidity venue interface.
 * Horizon strict-send and Soroswap aggregator ship in v1; Curve, Sushi, AXIS, and Zenex adapters plug in here.
 */
export interface FxVenueAdapter {
  readonly venue: FxVenue;
  getQuote(
    sourceAsset: string,
    destAsset: string,
    amount: number,
    options?: FxQuoteOptions,
  ): Promise<FxQuote | null>;
}
