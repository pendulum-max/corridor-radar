import type * as StellarSdk from "@stellar/stellar-sdk";
import type { OracleAdapter, OraclePriceQuote } from "./types";

function loadStellarSdk(): Promise<typeof StellarSdk> {
  return (
    new Function('return import("@stellar/stellar-sdk")') as () => Promise<typeof StellarSdk>
  )();
}

export const DEFAULT_REFLECTOR_FX_CONTRACT_ID =
  "CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC";

const REFLECTOR_FX_DECIMALS = 14;
const USD_STABLECOINS = new Set(["USDC", "PYUSD", "USDT0", "USDE", "MGUSD", "YLDS", "YUSDC"]);
const EUR_STABLECOINS = new Set(["EURC"]);

export interface ReflectorOracleOptions {
  /**
   * Optional HTTP proxy / REST endpoint exposing Reflector FX prices
   * (e.g. a Soroban RPC bridge or Reflector API returning `{ rate, decimals }`).
   */
  endpointUrl?: string;
  /**
   * Direct Stellar Soroban RPC URL (e.g. `https://rpc.mainnet.stellar.org`)
   * for querying the SEP-40 Reflector FX contract directly on-chain.
   */
  sorobanRpcUrl?: string;
  /**
   * Reflector FX Pulse Oracle contract ID (defaults to Stellar Mainnet FX contract).
   */
  contractId?: string;
  timeoutMs?: number;
}

interface ReflectorResponse {
  price?: string | number;
  rate?: number;
  decimals?: number;
}

function normalizeCurrency(code: string): string {
  const upper = code.toUpperCase();
  if (USD_STABLECOINS.has(upper)) return "USD";
  if (EUR_STABLECOINS.has(upper)) return "EUR";
  return upper;
}

/**
 * Stellar-native Reflector FX oracle adapter.
 * Supports both HTTP proxy mode (`endpointUrl`) and direct Soroban RPC SEP-40 `lastprice` calls (`sorobanRpcUrl`).
 */
export class ReflectorOracleAdapter implements OracleAdapter {
  readonly provider = "reflector" as const;

  constructor(private readonly options: ReflectorOracleOptions = {}) {}

  private async getRateViaHttp(base: string, quote: string): Promise<OraclePriceQuote> {
    const url = new URL("/price", this.options.endpointUrl!);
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
          ? Number(body.price) / 10 ** (body.decimals ?? REFLECTOR_FX_DECIMALS)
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

  private async fetchSorobanUsdPerUnit(currency: string): Promise<number> {
    if (currency === "USD") return 1;
    const {
      Account,
      BASE_FEE,
      Contract,
      Keypair,
      Networks,
      rpc,
      scValToNative,
      TransactionBuilder,
      xdr,
    } = await loadStellarSdk();
    const rpcServer = new rpc.Server(this.options.sorobanRpcUrl!, {
      allowHttp: this.options.sorobanRpcUrl!.startsWith("http://"),
    });
    const contract = new Contract(this.options.contractId ?? DEFAULT_REFLECTOR_FX_CONTRACT_ID);
    const dummySource = new Account(Keypair.random().publicKey(), "0");
    const assetArg = xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("Other"),
      xdr.ScVal.scvSymbol(currency),
    ]);
    const tx = new TransactionBuilder(dummySource, {
      fee: BASE_FEE,
      networkPassphrase: Networks.PUBLIC,
    })
      .addOperation(contract.call("lastprice", assetArg))
      .setTimeout(30)
      .build();

    const sim = await rpcServer.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
      throw new Error(`Reflector Soroban simulation failed for ${currency}`);
    }

    const decoded = scValToNative(sim.result.retval) as {
      price?: bigint | number | string;
    } | null;
    if (!decoded || decoded.price === undefined) {
      throw new Error(`Reflector Soroban returned empty price for ${currency}`);
    }

    const usdPerUnit = Number(decoded.price) / 10 ** REFLECTOR_FX_DECIMALS;
    if (!Number.isFinite(usdPerUnit) || usdPerUnit <= 0) {
      throw new Error(`Invalid Reflector Soroban price for ${currency}`);
    }
    return usdPerUnit;
  }

  private async getRateViaSoroban(base: string, quote: string): Promise<OraclePriceQuote> {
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

    const [usdPerBase, usdPerQuote] = await Promise.all([
      this.fetchSorobanUsdPerUnit(normalizedBase),
      this.fetchSorobanUsdPerUnit(normalizedQuote),
    ]);

    return {
      pair: `${base}/${quote}`,
      rate: usdPerBase / usdPerQuote,
      provider: this.provider,
      source: "live",
      fetchedAt: new Date().toISOString(),
    };
  }

  async getMidMarketRate(base: string, quote: string): Promise<OraclePriceQuote> {
    if (this.options.endpointUrl) {
      return this.getRateViaHttp(base, quote);
    }
    if (this.options.sorobanRpcUrl) {
      return this.getRateViaSoroban(base, quote);
    }
    throw new Error("Reflector endpointUrl or sorobanRpcUrl not configured");
  }
}

/**
 * Chains multiple oracle adapters in priority order (e.g. Reflector -> Pyth -> OpenER -> Indicative).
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
