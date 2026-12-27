import type { DataSource, FxVenue } from "../types";

export interface FxQuote {
  venue: FxVenue;
  sourceAsset: string;
  destAsset: string;
  inputAmount: number;
  outputAmount: number;
  rate: number;
  source: DataSource;
}

/**
 * Pluggable FX liquidity venue interface.
 * Horizon strict-send ships in v1; Curve, Sushi, AXIS, and Zenex adapters plug in here.
 */
export interface FxVenueAdapter {
  readonly venue: FxVenue;
  getQuote(sourceAsset: string, destAsset: string, amount: number): Promise<FxQuote | null>;
}
