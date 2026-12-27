import type { OracleAdapter, OraclePriceQuote } from "./types";

export interface ReflectorOracleOptions {
  /**
   * Optional HTTP proxy / REST endpoint exposing Reflector FX prices
   * (e.g. a Soroban RPC bridge or Reflector API returning `{ rate, decimals }`).
   */
  endpointUrl?: string;
  timeoutMs?: number;
}

interface ReflectorResponse {
  price?: string | number;
  rate?: number;
  decimals?: number;
}

/**
 * Stellar-native Reflector FX oracle adapter.
 * When `endpointUrl` is configured, fetches live mid-market FX quotes (including NGN, KES, GHS, ARS).
 */
export class ReflectorOracleAdapter implements OracleAdapter {
  readonly provider = "reflector" as const;

  constructor(private readonly options: ReflectorOracleOptions = {}) {}

  async getMidMarketRate(base: string, quote: string): Promise<OraclePriceQuote> {
    if (!this.options.endpointUrl) {
      throw new Error("Reflector endpointUrl not configured");
    }
    const url = new URL("/price", this.options.endpointUrl);
    url.searchParams.set("base", base.toUpperCase());
    url.searchParams.set("quote", quote.toUpperCase());

    const res = await fetch(url.toString(), {
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 4_000),
    });
    if (!res.ok) {
      throw new Error(`Reflector oracle returned HTTP ${res.status}`);
    }
    const body = (await res.json()) as ReflectorResponse;
    const rawRate =
      typeof body.rate === "number"
        ? body.rate
        : body.price !== undefined
          ? Number(body.price) / 10 ** (body.decimals ?? 14)
          : NaN;

    if (!Number.isFinite(rawRate) || rawRate <= 0) {
      throw new Error("Invalid Reflector oracle price payload");
    }

    return {
      pair: `${base}/${quote}`,
      rate: rawRate,
      provider: this.provider,
      source: "live",
      fetchedAt: new Date().toISOString(),
    };
  }
}

/**
 * Chains multiple oracle adapters in priority order (e.g. Reflector -> Pyth -> Indicative).
 * Always returns the first adapter that succeeds with a valid positive rate.
 */
export class CompositeOracleAdapter implements OracleAdapter {
  readonly provider;

  constructor(private readonly adapters: readonly OracleAdapter[]) {
    if (adapters.length === 0) {
      throw new Error("CompositeOracleAdapter requires at least one adapter");
    }
    this.provider = adapters[0]!.provider;
  }

  async getMidMarketRate(base: string, quote: string): Promise<OraclePriceQuote> {
    let lastError: unknown;
    for (const adapter of this.adapters) {
      try {
        const result = await adapter.getMidMarketRate(base, quote);
        if (Number.isFinite(result.rate) && result.rate > 0) {
          return result;
        }
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new Error(`No oracle adapter returned a rate for ${base}/${quote}`);
  }
}
