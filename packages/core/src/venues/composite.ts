import type { FxQuote, FxQuoteOptions, FxVenueAdapter } from "./types";

/**
 * Queries all configured FX venues in parallel and picks the quote with the highest outputAmount.
 */
export class CompositeFxVenueAdapter implements FxVenueAdapter {
  readonly venue;

  constructor(private readonly adapters: readonly FxVenueAdapter[]) {
    if (adapters.length === 0) {
      throw new Error("CompositeFxVenueAdapter requires at least one adapter");
    }
    this.venue = adapters[0]!.venue;
  }

  async getQuote(
    sourceAsset: string,
    destAsset: string,
    amount: number,
    options?: FxQuoteOptions,
  ): Promise<FxQuote | null> {
    const settled = await Promise.allSettled(
      this.adapters.map((adapter) => adapter.getQuote(sourceAsset, destAsset, amount, options)),
    );

    let best: FxQuote | null = null;
    for (const result of settled) {
      if (result.status !== "fulfilled" || !result.value) continue;
      if (!best || result.value.outputAmount > best.outputAmount) {
        best = result.value;
      }
    }
    return best;
  }
}
