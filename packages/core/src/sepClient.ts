export interface Sep1ProbeResult {
  domain: string;
  reachable: boolean;
  latencyMs: number;
  hasTransferServer: boolean;
  hasSep24Server: boolean;
  hasSep38QuoteServer: boolean;
  transferServerUrl: string | null;
  sep24ServerUrl: string | null;
  sep38QuoteServerUrl: string | null;
  webAuthEndpoint: string | null;
  sep31ServerUrl: string | null;
  error: string | null;
}

export interface Sep38InfoResult {
  quoteServerUrl: string;
  reachable: boolean;
  assets: Array<{ asset: string; countryCodes?: string[] }>;
  error: string | null;
}

export interface Sep38PriceQuote {
  price: number;
  totalPrice: number;
  sellAmount: number;
  buyAmount: number;
  feeTotal: number | null;
  source: "live";
}

export interface SepAssetInfo {
  code: string;
  enabled: boolean;
  feeFixed: number | null;
  feePercent: number | null;
  minAmount: number | null;
  maxAmount: number | null;
}

export interface SepInfoResult {
  serverUrl: string;
  reachable: boolean;
  deposit: SepAssetInfo[];
  withdraw: SepAssetInfo[];
  error: string | null;
}

function extractTomlValue(toml: string, key: string): string | null {
  const re = new RegExp(`^${key}\\s*=\\s*["']([^"']+)["']`, "m");
  const match = re.exec(toml);
  return match?.[1]?.trim() ?? null;
}

/**
 * Probe an anchor's SEP-1 `/.well-known/stellar.toml` to verify live uptime
 * and extract SEP-6 / SEP-24 / SEP-38 endpoint URLs.
 */
export async function probeAnchorSep1(domain: string, timeoutMs = 4_000): Promise<Sep1ProbeResult> {
  const startedAt = Date.now();
  try {
    const res = await fetch(`https://${domain}/.well-known/stellar.toml`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Date.now() - startedAt;
    if (!res.ok) {
      return {
        domain,
        reachable: false,
        latencyMs,
        hasTransferServer: false,
        hasSep24Server: false,
        hasSep38QuoteServer: false,
        transferServerUrl: null,
        sep24ServerUrl: null,
        sep38QuoteServerUrl: null,
        webAuthEndpoint: null,
        sep31ServerUrl: null,
        error: `HTTP ${res.status}`,
      };
    }
    const text = await res.text();
    const transferServerUrl = extractTomlValue(text, "TRANSFER_SERVER");
    const sep24ServerUrl = extractTomlValue(text, "TRANSFER_SERVER_SEP0024");
    const sep38QuoteServerUrl = extractTomlValue(text, "ANCHOR_QUOTE_SERVER");
    const webAuthEndpoint = extractTomlValue(text, "WEB_AUTH_ENDPOINT");
    const sep31ServerUrl = extractTomlValue(text, "DIRECT_PAYMENT_SERVER");

    return {
      domain,
      reachable: true,
      latencyMs,
      hasTransferServer: Boolean(transferServerUrl),
      hasSep24Server: Boolean(sep24ServerUrl),
      hasSep38QuoteServer: Boolean(sep38QuoteServerUrl),
      transferServerUrl,
      sep24ServerUrl,
      sep38QuoteServerUrl,
      webAuthEndpoint,
      sep31ServerUrl,
      error: null,
    };
  } catch (err) {
    return {
      domain,
      reachable: false,
      latencyMs: Date.now() - startedAt,
      hasTransferServer: false,
      hasSep24Server: false,
      hasSep38QuoteServer: false,
      transferServerUrl: null,
      sep24ServerUrl: null,
      sep38QuoteServerUrl: null,
      webAuthEndpoint: null,
      sep31ServerUrl: null,
      error: err instanceof Error ? err.message : "SEP-1 probe failed",
    };
  }
}

function mapSepInfoAssets(
  section?: Record<
    string,
    {
      enabled?: boolean;
      fee_fixed?: number;
      fee_percent?: number;
      min_amount?: number;
      max_amount?: number;
    }
  >,
): SepAssetInfo[] {
  if (!section || typeof section !== "object") return [];
  return Object.entries(section).map(([code, entry]) => ({
    code,
    enabled: entry.enabled !== false,
    feeFixed: typeof entry.fee_fixed === "number" ? entry.fee_fixed : null,
    feePercent: typeof entry.fee_percent === "number" ? entry.fee_percent : null,
    minAmount: typeof entry.min_amount === "number" ? entry.min_amount : null,
    maxAmount: typeof entry.max_amount === "number" ? entry.max_amount : null,
  }));
}

/**
 * Fetch live public SEP-6 or SEP-24 `/info` metadata (fees, limits, enabled currencies).
 */
export async function fetchSepInfo(serverUrl: string, timeoutMs = 4_000): Promise<SepInfoResult> {
  const cleanUrl = serverUrl.replace(/\/+$/, "");
  try {
    const res = await fetch(`${cleanUrl}/info`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return {
        serverUrl: cleanUrl,
        reachable: false,
        deposit: [],
        withdraw: [],
        error: `HTTP ${res.status}`,
      };
    }
    const body = (await res.json()) as {
      deposit?: Parameters<typeof mapSepInfoAssets>[0];
      withdraw?: Parameters<typeof mapSepInfoAssets>[0];
    };
    return {
      serverUrl: cleanUrl,
      reachable: true,
      deposit: mapSepInfoAssets(body.deposit),
      withdraw: mapSepInfoAssets(body.withdraw),
      error: null,
    };
  } catch (err) {
    return {
      serverUrl: cleanUrl,
      reachable: false,
      deposit: [],
      withdraw: [],
      error: err instanceof Error ? err.message : "SEP /info fetch failed",
    };
  }
}

/**
 * Format an asset identifier in SEP-38 notation (`stellar:native`, `stellar:CODE:ISSUER`, or `iso4217:CODE`).
 */
export function formatSep38Asset(code: string, issuer?: string | null): string {
  const upper = code.toUpperCase();
  if (upper === "XLM" || upper === "NATIVE") {
    return "stellar:native";
  }
  if (issuer) {
    return `stellar:${code}:${issuer}`;
  }
  return `iso4217:${upper}`;
}

/**
 * Fetch supported assets from a SEP-38 `ANCHOR_QUOTE_SERVER/info` endpoint.
 */
export async function fetchSep38Info(
  quoteServerUrl: string,
  timeoutMs = 4_000,
): Promise<Sep38InfoResult> {
  const cleanUrl = quoteServerUrl.replace(/\/+$/, "");
  try {
    const res = await fetch(`${cleanUrl}/info`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return {
        quoteServerUrl: cleanUrl,
        reachable: false,
        assets: [],
        error: `HTTP ${res.status}`,
      };
    }
    const body = (await res.json()) as {
      assets?: Array<{ asset: string; country_codes?: string[] }>;
    };
    return {
      quoteServerUrl: cleanUrl,
      reachable: true,
      assets: (body.assets ?? []).map((a) => ({
        asset: a.asset,
        countryCodes: a.country_codes,
      })),
      error: null,
    };
  } catch (err) {
    return {
      quoteServerUrl: cleanUrl,
      reachable: false,
      assets: [],
      error: err instanceof Error ? err.message : "SEP-38 /info fetch failed",
    };
  }
}

/**
 * Fetch an indicative SEP-38 `/price` quote (falling back to `/prices` if `/price` is unavailable).
 */
export async function fetchSep38Price(
  quoteServerUrl: string,
  params: {
    sellAsset: string;
    buyAsset: string;
    sellAmount: string;
    context?: "sep6" | "sep24" | "sep31";
  },
  authToken?: string,
  timeoutMs = 4_000,
): Promise<Sep38PriceQuote | null> {
  const cleanUrl = quoteServerUrl.replace(/\/+$/, "");
  const headers: Record<string, string> = {};
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  try {
    const url = new URL(`${cleanUrl}/price`);
    url.searchParams.set("sell_asset", params.sellAsset);
    url.searchParams.set("buy_asset", params.buyAsset);
    url.searchParams.set("sell_amount", params.sellAmount);
    url.searchParams.set("context", params.context ?? "sep24");

    const res = await fetch(url.toString(), {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.ok) {
      const body = (await res.json()) as {
        price?: string;
        total_price?: string;
        sell_amount?: string;
        buy_amount?: string;
        fee?: { total?: string };
      };
      const sellAmount = Number(body.sell_amount ?? params.sellAmount);
      const buyAmount = Number(body.buy_amount);
      const price = Number(body.price);
      const totalPrice = Number(body.total_price ?? body.price);
      if (
        Number.isFinite(buyAmount) &&
        buyAmount > 0 &&
        Number.isFinite(sellAmount) &&
        sellAmount > 0
      ) {
        return {
          price: Number.isFinite(price) && price > 0 ? price : buyAmount / sellAmount,
          totalPrice:
            Number.isFinite(totalPrice) && totalPrice > 0 ? totalPrice : buyAmount / sellAmount,
          sellAmount,
          buyAmount,
          feeTotal: body.fee?.total !== undefined ? Number(body.fee.total) : null,
          source: "live",
        };
      }
    }

    // Fallback to /prices for anchors that expose multi-asset indicative quotes without /price
    const pricesUrl = new URL(`${cleanUrl}/prices`);
    pricesUrl.searchParams.set("sell_asset", params.sellAsset);
    pricesUrl.searchParams.set("sell_amount", params.sellAmount);

    const pricesRes = await fetch(pricesUrl.toString(), {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!pricesRes.ok) return null;

    const pricesBody = (await pricesRes.json()) as {
      buy_assets?: Array<{ asset: string; price?: string; decimals?: number }>;
    };
    const match = (pricesBody.buy_assets ?? []).find(
      (a) => a.asset.toLowerCase() === params.buyAsset.toLowerCase(),
    );
    if (!match || !match.price) return null;
    const sellAmount = Number(params.sellAmount);
    const price = Number(match.price);
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(sellAmount) || sellAmount <= 0) {
      return null;
    }
    return {
      price,
      totalPrice: price,
      sellAmount,
      buyAmount: sellAmount / price,
      feeTotal: null,
      source: "live",
    };
  } catch {
    return null;
  }
}
