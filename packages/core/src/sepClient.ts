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
  error: string | null;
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
        error: `HTTP ${res.status}`,
      };
    }
    const text = await res.text();
    const transferServerUrl = extractTomlValue(text, "TRANSFER_SERVER");
    const sep24ServerUrl = extractTomlValue(text, "TRANSFER_SERVER_SEP0024");
    const sep38QuoteServerUrl = extractTomlValue(text, "ANCHOR_QUOTE_SERVER");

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
